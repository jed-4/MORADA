import { useState } from "react";
import { Layers, SlidersHorizontal } from "lucide-react";
import type { Task } from "@shared/schema";
import { ToolbarIconButton } from "@/components/layout/PageToolbar";
import {
  GroupSortPanel, PropertiesPanel, ResponsivePanel,
  type MoradaColumn, type MoradaGroupOption, type MoradaSortOption, type MoradaTableState,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";

/** Group & sort, and which columns show: quiet icons at the end of the list's toolbar. */
export function TaskLayoutButtons({ state, columns, groups, sorts }: {
  state: MoradaTableState;
  columns: MoradaColumn<Task>[];
  groups: MoradaGroupOption<Task>[];
  sorts: MoradaSortOption<Task>[];
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  return (
    <>
      <ResponsivePanel
        open={open}
        onOpenChange={setOpen}
        title="Group & sort"
        testId="panel-group-sort"
        trigger={<ToolbarIconButton icon={Layers} label="Group & sort" active={state.sortChanged} data-testid="button-group-tasks" />}
      >
        <GroupSortPanel groups={groups} sorts={sorts} state={state} columns={columns} />
      </ResponsivePanel>
      {!isMobile && (
        <ResponsivePanel
          open={state.propertiesOpen}
          onOpenChange={state.setPropertiesOpen}
          title="Properties"
          testId="panel-properties"
          trigger={<ToolbarIconButton icon={SlidersHorizontal} label="Properties" active={state.columnsChanged} data-testid="button-properties-tasks" />}
        >
          <PropertiesPanel columns={columns} state={state} />
        </ResponsivePanel>
      )}
    </>
  );
}
