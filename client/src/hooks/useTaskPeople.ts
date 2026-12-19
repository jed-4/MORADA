import { useCallback } from "react";
import { usePeople } from "@/hooks/use-people";
import { personName, resolveTaskAssignees, type AssignableTask } from "@shared/taskAssignees";

/**
 * Who is on a task, for every list, board, calendar and card: ids first
 * (including the older single assignee), named from the people list.
 */
export function useTaskPeople() {
  const people = usePeople();
  const { byId } = people;
  const assigneesOf = useCallback(
    (task: AssignableTask) => resolveTaskAssignees(task, (id) => personName(byId.get(id))),
    [byId],
  );
  return { ...people, assigneesOf };
}
