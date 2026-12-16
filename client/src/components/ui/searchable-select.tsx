"use client"

import * as React from "react"
import { Check, ChevronsUpDown, Search, X, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

export interface SearchableSelectOption {
  value: string
  label: string
  description?: string
  icon?: React.ReactNode
  /** Shown after the label, in the list and the trigger (e.g. an "Archived" tag). */
  badge?: React.ReactNode
  disabled?: boolean
  group?: string
}

/**
 * Deterministic ranked matcher, used in place of cmdk's default scorer.
 *
 * cmdk ranks by fuzzy subsequence, which reads as broken on codes: searching
 * "429" surfaces anything containing 4, 2 and 9 in order, and an exact hit can
 * rank below noise. This ranks by how the match starts instead —
 * exact > whole-string prefix > word prefix > substring > nothing — so typing a
 * code or the first word of a name puts that option on top.
 *
 * Exported so hand-rolled Command pickers can adopt the same behaviour without
 * moving to SearchableSelect wholesale.
 */
export function rankedCommandFilter(itemValue: string, search: string): number {
  const q = search.trim().toLowerCase()
  if (!q) return 1
  const haystack = itemValue.toLowerCase()
  if (haystack === q) return 1
  if (haystack.startsWith(q)) return 0.9
  // Word-boundary prefix: "gen" should hit "429 - General Expenses".
  if (new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(haystack)) return 0.8
  if (haystack.includes(q)) return 0.6
  // Every whitespace-separated term present somewhere, so "gen exp" still works.
  const terms = q.split(/\s+/)
  if (terms.length > 1 && terms.every((t) => haystack.includes(t))) return 0.4
  return 0
}

/** Everything a search should look at, not just the visible label. */
function searchCorpus(option: SearchableSelectOption): string {
  return [option.label, option.description, option.value].filter(Boolean).join(" ")
}

interface SearchableSelectProps {
  options: SearchableSelectOption[]
  value?: string
  onValueChange: (value: string) => void
  placeholder?: string
  searchPlaceholder?: string
  emptyMessage?: string
  disabled?: boolean
  className?: string
  triggerClassName?: string
  allowClear?: boolean
  /**
   * Groups that start collapsed behind a "Show <group> (n)" row — e.g. archived
   * people at the bottom of a people picker. Typing a search opens them.
   */
  collapsedGroups?: string[]
  "data-testid"?: string
}

export function SearchableSelect({
  options,
  value,
  onValueChange,
  placeholder = "Select an option...",
  searchPlaceholder = "Search...",
  emptyMessage = "No results found.",
  disabled = false,
  className,
  triggerClassName,
  allowClear = false,
  collapsedGroups = [],
  "data-testid": testId,
}: SearchableSelectProps) {
  const [open, setOpen] = React.useState(false)
  const [searchValue, setSearchValue] = React.useState("")
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({})
  const isCollapsed = (group: string) =>
    collapsedGroups.includes(group) && !expanded[group] && !searchValue.trim()

  const selectedOption = options.find((option) => option.value === value)

  const groupedOptions = React.useMemo(() => {
    const groups: Record<string, SearchableSelectOption[]> = {}
    const ungrouped: SearchableSelectOption[] = []

    options.forEach((option) => {
      if (option.group) {
        if (!groups[option.group]) {
          groups[option.group] = []
        }
        groups[option.group].push(option)
      } else {
        ungrouped.push(option)
      }
    })

    return { groups, ungrouped }
  }, [options])

  const handleSelect = (selectedValue: string) => {
    onValueChange(selectedValue === value ? "" : selectedValue)
    setOpen(false)
    setSearchValue("")
  }

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation()
    onValueChange("")
  }

  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            "w-full justify-between font-normal",
            !selectedOption && "text-muted-foreground",
            triggerClassName
          )}
          data-testid={testId}
        >
          <span className="truncate flex items-center gap-2">
            {selectedOption?.icon}
            {selectedOption?.label || placeholder}
            {selectedOption?.badge}
          </span>
          <div className="flex items-center gap-1 ml-2 shrink-0">
            {allowClear && value && (
              <X
                className="h-3 w-3 opacity-50 hover:opacity-100"
                onClick={handleClear}
              />
            )}
            <ChevronsUpDown className="h-4 w-4 opacity-50" />
          </div>
        </Button>
      </PopoverTrigger>
      <PopoverContent className={cn("p-0", className)} align="start">
        <Command shouldFilter={true} filter={rankedCommandFilter}>
          <CommandInput
            placeholder={searchPlaceholder}
            value={searchValue}
            onValueChange={setSearchValue}
          />
          <CommandList>
            <CommandEmpty>{emptyMessage}</CommandEmpty>
            {groupedOptions.ungrouped.length > 0 && (
              <CommandGroup>
                {groupedOptions.ungrouped.map((option) => (
                  <CommandItem
                    key={option.value}
                    value={searchCorpus(option)}
                    onSelect={() => handleSelect(option.value)}
                    disabled={option.disabled}
                    className="cursor-pointer"
                    data-testid={`option-${option.value}`}
                  >
                    <Check
                      className={cn(
                        "mr-2 h-4 w-4",
                        value === option.value ? "opacity-100" : "opacity-0"
                      )}
                    />
                    <div className="flex flex-col">
                      <span className="flex items-center gap-2">
                        {option.icon}
                        {option.label}
                        {option.badge}
                      </span>
                      {option.description && (
                        <span className="text-xs text-muted-foreground">
                          {option.description}
                        </span>
                      )}
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {Object.entries(groupedOptions.groups).map(([groupName, groupOptions]) => isCollapsed(groupName) ? (
              <CommandGroup key={groupName}>
                <CommandItem
                  value={`__show__ ${groupName}`}
                  onSelect={() => setExpanded((e) => ({ ...e, [groupName]: true }))}
                  className="cursor-pointer text-muted-foreground text-xs"
                  data-testid={`option-show-group-${groupName.toLowerCase()}`}
                >
                  <ChevronRight className="mr-2 h-3.5 w-3.5" />
                  Show {groupName.toLowerCase()} ({groupOptions.length})
                </CommandItem>
              </CommandGroup>
            ) : (
              <CommandGroup key={groupName} heading={groupName}>
                {groupOptions.map((option) => (
                  <CommandItem
                    key={option.value}
                    value={searchCorpus(option)}
                    onSelect={() => handleSelect(option.value)}
                    disabled={option.disabled}
                    className="cursor-pointer"
                    data-testid={`option-${option.value}`}
                  >
                    <Check
                      className={cn(
                        "mr-2 h-4 w-4",
                        value === option.value ? "opacity-100" : "opacity-0"
                      )}
                    />
                    <div className="flex flex-col">
                      <span className="flex items-center gap-2">
                        {option.icon}
                        {option.label}
                        {option.badge}
                      </span>
                      {option.description && (
                        <span className="text-xs text-muted-foreground">
                          {option.description}
                        </span>
                      )}
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
