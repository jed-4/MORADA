import { Storage, File } from "@google-cloud/storage";
import { Response } from "express";
import { randomUUID } from "crypto";
import {
  isLocalObjectStorage,
  LocalObjectFile,
  localUploadName,
} from "./localObjectStorage";
import {
  ObjectAclPolicy,
  ObjectPermission,
  canAccessObject,
  getObjectAclPolicy,
  setObjectAclPolicy,
} from "./objectAcl";

const REPLIT_SIDECAR_ENDPOINT = "http://127.0.0.1:1106";

// The object storage client is used to interact with the object storage service.
export const objectStorageClient = new Storage({
  credentials: {
    audience: "replit",
    subject_token_type: "access_token",
    token_url: `${REPLIT_SIDECAR_ENDPOINT}/token`,
    type: "external_account",
    credential_source: {
      url: `${REPLIT_SIDECAR_ENDPOINT}/credential`,
      format: {
        type: "json",
        subject_token_field_name: "access_token",
      },
    },
    universe_domain: "googleapis.com",
  },
  projectId: "",
});

export class ObjectNotFoundError extends Error {
  constructor() {
    super("Object not found");
    this.name = "ObjectNotFoundError";
    Object.setPrototypeOf(this, ObjectNotFoundError.prototype);
  }
}

// The object storage service is used to interact with the object storage service.
/**
 * Either backend's file handle. The two share the members this codebase uses —
 * see localObjectStorage — so nothing downstream has to know which it holds.
 */
export type StoredFile = File | LocalObjectFile;

export class ObjectStorageService {
  constructor() {}

  // Gets the public object search paths.
  getPublicObjectSearchPaths(): Array<string> {
    const pathsStr = process.env.PUBLIC_OBJECT_SEARCH_PATHS || "";
    const paths = Array.from(
      new Set(
        pathsStr
          .split(",")
          .map((path) => path.trim())
          .filter((path) => path.length > 0)
      )
    );
    if (paths.length === 0) {
      throw new Error(
        "PUBLIC_OBJECT_SEARCH_PATHS not set. Create a bucket in 'Object Storage' " +
          "tool and set PUBLIC_OBJECT_SEARCH_PATHS env var (comma-separated paths)."
      );
    }
    return paths;
  }

  // Gets the private object directory.
  getPrivateObjectDir(): string {
    const dir = process.env.PRIVATE_OBJECT_DIR || "";
    // On disk there is no bucket to name; the layout below the root is the
    // same, so callers that build "<dir>/uploads/<id>" still get what they
    // expect.
    if (!dir && isLocalObjectStorage()) return "/local";
    if (!dir) {
      throw new Error(
        "PRIVATE_OBJECT_DIR not set. Create a bucket in 'Object Storage' " +
          "tool and set PRIVATE_OBJECT_DIR env var."
      );
    }
    return dir;
  }

  // Search for a public object from the search paths.
  async searchPublicObject(filePath: string): Promise<StoredFile | null> {
    for (const searchPath of this.getPublicObjectSearchPaths()) {
      const fullPath = `${searchPath}/${filePath}`;

      // Full path format: /<bucket_name>/<object_name>
      const { bucketName, objectName } = parseObjectPath(fullPath);
      const bucket = objectStorageClient.bucket(bucketName);
      const file = bucket.file(objectName);

      // Check if file exists
      const [exists] = await file.exists();
      if (exists) {
        return file;
      }
    }

    return null;
  }

  // Downloads an object to the response.
  /**
   * `cache` is a lifetime in seconds, or the exact headers for a caller that
   * knows the file can never change.
   */
  async downloadObject(
    file: StoredFile,
    res: Response,
    cache: number | { cacheControl: string; etag: string } = 3600,
  ) {
    try {
      // Get file metadata
      const [metadata] = await file.getMetadata();
      // Get the ACL policy for the object.
      // Only asked for when it decides the header: it is another trip to storage.
      const aclPolicy = typeof cache === "number" ? await getObjectAclPolicy(file) : null;
      const isPublic = aclPolicy?.visibility === "public";
      // Set appropriate headers
      res.set({
        "Content-Type": metadata.contentType || "application/octet-stream",
        "Content-Length": metadata.size,
        ...(typeof cache === "number"
          ? { "Cache-Control": `${isPublic ? "public" : "private"}, max-age=${cache}` }
          : { "Cache-Control": cache.cacheControl, ETag: cache.etag }),
      });

      // Stream the file to the response
      const stream = file.createReadStream();

      stream.on("error", (err) => {
        console.error("Stream error:", err);
        if (!res.headersSent) {
          res.status(500).json({ error: "Error streaming file" });
        }
      });

      stream.pipe(res);
    } catch (error) {
      console.error("Error downloading file:", error);
      if (!res.headersSent) {
        res.status(500).json({ error: "Error downloading file" });
      }
    }
  }

  // Gets the upload URL for an object entity.
  async getObjectEntityUploadURL(): Promise<string> {
    if (isLocalObjectStorage()) {
      /* There is nothing to sign on a local disk. The URL is a real endpoint
         that accepts the same PUT the signed GCS URL would, so Uppy and the
         legacy direct-upload flow work unchanged — the id in the path is the
         object name, exactly as it would be in the bucket. */
      return `/api/uploads/local/${randomUUID()}`;
    }
    const privateObjectDir = this.getPrivateObjectDir();
    if (!privateObjectDir) {
      throw new Error(
        "PRIVATE_OBJECT_DIR not set. Create a bucket in 'Object Storage' " +
          "tool and set PRIVATE_OBJECT_DIR env var."
      );
    }

    const objectId = randomUUID();
    const fullPath = `${privateObjectDir}/uploads/${objectId}`;

    const { bucketName, objectName } = parseObjectPath(fullPath);

    // Sign URL for PUT method with TTL
    return signObjectURL({
      bucketName,
      objectName,
      method: "PUT",
      ttlSec: 900,
    });
  }

  // Uploads a buffer directly to object storage (server-side, no CORS issues).
  // Returns the normalised /objects/... path used by the serving route.
  async uploadObjectEntity(
    buffer: Buffer,
    contentType: string,
    companyId: string,
  ): Promise<string> {
    if (isLocalObjectStorage()) {
      const objectId = randomUUID();
      await new LocalObjectFile(localUploadName(objectId)).save(buffer, {
        contentType: contentType || "application/octet-stream",
        metadata: { companyId },
      });
      // The SAME app-level path the GCS branch returns, so what is stored in
      // the database does not depend on which machine wrote it.
      return `/objects/company/${companyId}/uploads/${objectId}`;
    }
    const privateObjectDir = this.getPrivateObjectDir();
    const objectId = randomUUID();
    const fullPath = `${privateObjectDir}/uploads/${objectId}`;
    const { bucketName, objectName } = parseObjectPath(fullPath);
    const bucket = objectStorageClient.bucket(bucketName);
    const file = bucket.file(objectName);
    await file.save(buffer, {
      contentType: contentType || "application/octet-stream",
      metadata: { companyId },
    });
    // Build the app-level path the serving route understands
    const rawObjectPath = `/objects/uploads/${objectId}`;
    return `/objects/company/${companyId}${rawObjectPath.replace('/objects', '')}`;
  }

  /**
   * A stored file at a FIXED name under the private dir, for objects the
   * server derives rather than uploads (e.g. take-off page renders). The name
   * is relative ("uploads/takeoff-renders/<planId>/p1-thumb.webp") and must
   * not climb out with "..".
   */
  private fileAt(relativeName: string): StoredFile {
    const name = relativeName.replace(/^\/+/, "");
    if (!name || name.split("/").some((seg) => seg === ".." || seg === "")) {
      throw new Error(`Bad object name: ${relativeName}`);
    }
    if (isLocalObjectStorage()) return new LocalObjectFile(name);
    const dir = this.getPrivateObjectDir().replace(/\/+$/, "");
    const { bucketName, objectName } = parseObjectPath(`${dir}/${name}`);
    return objectStorageClient.bucket(bucketName).file(objectName);
  }

  /** Save at a fixed name; returns the /objects/company/<id>/... path the serving route reads. */
  async saveObjectEntityAt(relativeName: string, buffer: Buffer, contentType: string, companyId: string): Promise<string> {
    await this.fileAt(relativeName).save(buffer, { contentType, metadata: { companyId } });
    return `/objects/company/${companyId}/${relativeName.replace(/^\/+/, "")}`;
  }

  /** Read a fixed-name object, or null when it doesn't exist. */
  async readObjectEntityAt(relativeName: string): Promise<Buffer | null> {
    const file = this.fileAt(relativeName);
    const [exists] = await file.exists();
    if (!exists) return null;
    const [buf] = await file.download();
    return buf;
  }

  /** Delete a fixed-name object; missing is fine. */
  async deleteObjectEntityAt(relativeName: string): Promise<void> {
    try { await this.fileAt(relativeName).delete(); } catch { /* already gone */ }
  }

  // Gets the object entity file from the object path.
  async getObjectEntityFile(objectPath: string): Promise<StoredFile> {
    if (!objectPath.startsWith("/objects/")) {
      throw new ObjectNotFoundError();
    }

    const parts = objectPath.slice(1).split("/");
    if (parts.length < 2) {
      throw new ObjectNotFoundError();
    }

    const entityId = parts.slice(1).join("/");

    if (isLocalObjectStorage()) {
      /* Stored paths carry a company segment — /objects/company/<id>/uploads/<x>
         — which the GCS branch strips before hitting the bucket, because the
         bucket is flat. Same here, or a file saved as "uploads/<x>" would be
         looked for under a company directory that was never written. */
      const flat = entityId.replace(/^company\/[^/]+\//, "");
      const local = new LocalObjectFile(flat);
      const [exists] = await local.exists();
      if (!exists) throw new ObjectNotFoundError();
      return local;
    }

    let entityDir = this.getPrivateObjectDir();
    if (!entityDir.endsWith("/")) {
      entityDir = `${entityDir}/`;
    }
    const objectEntityPath = `${entityDir}${entityId}`;
    const { bucketName, objectName } = parseObjectPath(objectEntityPath);
    const bucket = objectStorageClient.bucket(bucketName);
    const objectFile = bucket.file(objectName);
    const [exists] = await objectFile.exists();
    if (!exists) {
      throw new ObjectNotFoundError();
    }
    return objectFile;
  }

  normalizeObjectEntityPath(
    rawPath: string,
  ): string {
    /* The local upload endpoint is where the signed GCS URL would be, so it
       normalises the same way: back to the object's own path. Without this the
       caller builds "/objects/company/<id>/api/uploads/local/<uuid>" and then
       looks for a file by that name. */
    const local = rawPath.match(/^\/api\/uploads\/local\/([0-9a-f-]+)$/i);
    if (local) return `/objects/uploads/${local[1]}`;

    if (!rawPath.startsWith("https://storage.googleapis.com/")) {
      return rawPath;
    }
  
    // Extract the path from the URL by removing query parameters and domain
    const url = new URL(rawPath);
    const rawObjectPath = url.pathname;
  
    let objectEntityDir = this.getPrivateObjectDir();
    if (!objectEntityDir.endsWith("/")) {
      objectEntityDir = `${objectEntityDir}/`;
    }
  
    if (!rawObjectPath.startsWith(objectEntityDir)) {
      return rawObjectPath;
    }
  
    // Extract the entity ID from the path
    const entityId = rawObjectPath.slice(objectEntityDir.length);
    return `/objects/${entityId}`;
  }

  // Tries to set the ACL policy for the object entity and return the normalized path.
  async trySetObjectEntityAclPolicy(
    rawPath: string,
    aclPolicy: ObjectAclPolicy
  ): Promise<string> {
    const normalizedPath = this.normalizeObjectEntityPath(rawPath);
    if (!normalizedPath.startsWith("/")) {
      return normalizedPath;
    }

    const objectFile = await this.getObjectEntityFile(normalizedPath);
    await setObjectAclPolicy(objectFile, aclPolicy);
    return normalizedPath;
  }

  // Checks if the user can access the object entity.
  async canAccessObjectEntity({
    userId,
    objectFile,
    requestedPermission,
  }: {
    userId?: string;
    objectFile: StoredFile;
    requestedPermission?: ObjectPermission;
  }): Promise<boolean> {
    return canAccessObject({
      userId,
      objectFile,
      requestedPermission: requestedPermission ?? ObjectPermission.READ,
    });
  }
}

function parseObjectPath(path: string): {
  bucketName: string;
  objectName: string;
} {
  if (!path.startsWith("/")) {
    path = `/${path}`;
  }
  const pathParts = path.split("/");
  if (pathParts.length < 3) {
    throw new Error("Invalid path: must contain at least a bucket name");
  }

  const bucketName = pathParts[1];
  const objectName = pathParts.slice(2).join("/");

  return {
    bucketName,
    objectName,
  };
}

async function signObjectURL({
  bucketName,
  objectName,
  method,
  ttlSec,
}: {
  bucketName: string;
  objectName: string;
  method: "GET" | "PUT" | "DELETE" | "HEAD";
  ttlSec: number;
}): Promise<string> {
  const request = {
    bucket_name: bucketName,
    object_name: objectName,
    method,
    expires_at: new Date(Date.now() + ttlSec * 1000).toISOString(),
  };
  const response = await fetch(
    `${REPLIT_SIDECAR_ENDPOINT}/object-storage/signed-object-url`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    }
  );
  if (!response.ok) {
    throw new Error(
      `Failed to sign object URL, errorcode: ${response.status}, ` +
        `make sure you're running on Replit`
    );
  }

  const { signed_url: signedURL } = await response.json();
  return signedURL;
}

