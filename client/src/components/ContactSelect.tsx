import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { SearchableSelect, SearchableSelectOption } from "@/components/ui/searchable-select";
import type { Contact, User } from "@shared/schema";

interface ContactSelectProps {
  value?: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  allowClear?: boolean;
  allowNone?: boolean;
  allowBusiness?: boolean;
  allowUsers?: boolean;
  contactType?: "client" | "subcontractor" | "supplier" | "consultant" | "other";
  className?: string;
  /** Classes for the button itself; className goes to the list it opens. */
  triggerClassName?: string;
  "data-testid"?: string;
}

export function ContactSelect({
  value,
  onValueChange,
  placeholder = "Select contact...",
  disabled = false,
  allowClear = false,
  allowNone = true,
  allowBusiness = false,
  allowUsers = false,
  contactType,
  className,
  triggerClassName,
  "data-testid": testId,
}: ContactSelectProps) {
  const { data: allContacts = [], isLoading: contactsLoading } = useQuery<Contact[]>({
    queryKey: ["/api/contacts"],
  });

  const { data: user } = useQuery<User & { companyNickname?: string }>({
    queryKey: ["/api/auth/user"],
  });

  const { data: assignableUsers = [], isLoading: usersLoading } = useQuery<any[]>({
    queryKey: ["/api/users/assignable"],
    enabled: allowUsers,
  });

  const isLoading = contactsLoading || (allowUsers && usersLoading);

  const contacts = useMemo(() => {
    if (!contactType) return allContacts;
    return allContacts.filter((c) => c.contactType === contactType);
  }, [allContacts, contactType]);

  const options: SearchableSelectOption[] = useMemo(() => {
    const opts: SearchableSelectOption[] = [];

    if (allowNone) {
      opts.push({
        value: "none",
        label: "None",
      });
    }

    if (allowUsers && assignableUsers.length > 0) {
      assignableUsers.forEach((u: any) => {
        const displayName = u.name || u.email || "Team member";
        opts.push({
          value: `user:${u.id}`,
          label: displayName,
          description: u.email || undefined,
          group: "Company",
        });
      });
    }

    if (allowBusiness && user?.companyId) {
      const businessName = (user as any)?.companyNickname || "The Business";
      opts.push({
        value: `company:${user.companyId}`,
        label: businessName,
        description: "Assign to your business",
        group: "Business",
      });
    }

    contacts.forEach((contact) => {
      const companyName = (contact.company || '').trim();
      const contactName = (contact.name || '').trim();
      let displayName: string;
      if (companyName && contactName && companyName.toLowerCase() !== contactName.toLowerCase()) {
        displayName = `${companyName} - ${contactName}`;
      } else {
        displayName = companyName || contactName || 'Unnamed Contact';
      }

      opts.push({
        value: contact.id,
        label: displayName,
        description: contact.email || undefined,
        group: contact.contactType || undefined,
      });
    });

    return opts;
  }, [contacts, allowNone, allowBusiness, allowUsers, assignableUsers, user]);

  const handleValueChange = (newValue: string) => {
    if (newValue === "none") {
      onValueChange("");
    } else {
      onValueChange(newValue);
    }
  };

  const placeholderText = contactType
    ? `Select ${contactType}...`
    : placeholder;

  return (
    <SearchableSelect
      options={options}
      value={value || (allowNone ? "none" : undefined)}
      onValueChange={handleValueChange}
      placeholder={isLoading ? "Loading..." : placeholderText}
      searchPlaceholder={`Search ${contactType || 'contacts'}...`}
      emptyMessage={`No ${contactType || 'contacts'} found.`}
      disabled={disabled || isLoading}
      allowClear={allowClear}
      className={className}
      triggerClassName={triggerClassName}
      data-testid={testId}
    />
  );
}
