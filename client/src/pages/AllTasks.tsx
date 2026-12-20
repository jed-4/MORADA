import { useSearch } from "wouter";
import BusinessTasks from "./BusinessTasks";
import Tasks from "./Tasks";

/** All Items › Tasks: every project's tasks. Links that name a project (/tasks?projectId=…) open that one's. */
export default function AllTasks() {
  return new URLSearchParams(useSearch()).get("projectId") ? <Tasks /> : <BusinessTasks everyProject />;
}
