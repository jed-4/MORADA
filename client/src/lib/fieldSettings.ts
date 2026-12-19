import type { QueryClient } from "@tanstack/react-query";

const FIELD_SETTINGS = ["/api/field-options", "/api/field-categories"];

/**
 * Call after any change in Field Settings. The same options are read under two
 * addresses ("/api/field-options" by the settings page itself,
 * "/api/field-categories…" by everything that uses them) and nothing in the app
 * goes stale by itself, so refreshing only the first left Tasks on the old
 * statuses until the page was reloaded. Tasks go too: the server sorts and
 * counts them by status.
 */
export function refreshFieldSettings(client: QueryClient) {
  return Promise.all([
    client.invalidateQueries({
      predicate: ({ queryKey: [first] }) => typeof first === "string" && FIELD_SETTINGS.some((path) => first.startsWith(path)),
    }),
    client.invalidateQueries({ queryKey: ["/api/tasks"] }),
  ]);
}
