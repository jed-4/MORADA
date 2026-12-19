/** What to say when a task couldn't be deleted. The server answers 403 to a role without Tasks → Delete. */
export function taskDeleteError(error: any): { title: string; description: string } {
  return error?.status === 403
    ? {
        title: "You don't have permission to delete tasks",
        description: "Ask an admin to turn on Delete for Tasks in your role.",
      }
    : { title: "Couldn't delete the task", description: error?.message || "Please try again." };
}
