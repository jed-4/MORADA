import { storage } from "../storage";
import { sendReminderEmail } from "./email";
import { addDays, addWeeks, addMonths, differenceInMinutes, differenceInHours, startOfDay, format } from "date-fns";
import { emitNotification } from "../socketManager";
import { db } from "../db";
import { notifications } from "@shared/schema";
import {
  zonedNow,
  businessReminderDue,
  resolveBusinessRecipients,
  nextPersonalDueAt,
} from "@shared/reminderSchedule";

let isProcessorRunning = false;
let lastInsuranceCheckDate: string | null = null;
let lastArchivedContactCleanupDate: string | null = null;
let lastOverheadActualsSyncDate: string | null = null;
// When a sync fails we deliberately do NOT mark the day done, so it retries.
// The processor ticks every minute, so the retry needs its own floor or a
// persistently failing Xero connection would be hammered 1,440 times a day.
let lastOverheadActualsAttemptMs = 0;
const OVERHEAD_SYNC_RETRY_FLOOR_MS = 30 * 60 * 1000;
let processorInterval: NodeJS.Timeout | null = null;
const timesheetReminderSent = new Map<string, number>();

export async function processReminders() {
  if (isProcessorRunning) {
    console.log("[ReminderProcessor] Previous processing still in progress, skipping...");
    return;
  }
  
  isProcessorRunning = true;
  console.log("[ReminderProcessor] Starting reminder processing...");
  
  try {
    const now = new Date();
    
    // Reminders are scheduled against the configured wall clock, not the
    // server's. The processor used to compare `new Date().toTimeString()` — the
    // server's local time — so on a UTC host a 16:30 Australian reminder fired
    // at 03:30 the next morning. The timezone is each company's own setting
    // (migration 0124), read once per company per tick.
    const timeZones = new Map<string, string>();
    const timeZoneFor = async (companyId: string | null | undefined): Promise<string> => {
      const key = companyId ?? "";
      const cached = timeZones.get(key);
      if (cached) return cached;
      let tz = "Australia/Sydney";
      try {
        const cfg = await storage.getSystemConfiguration(companyId);
        if (cfg?.timezone) tz = cfg.timezone;
      } catch {
        // Fall back to the default rather than skip the reminder.
      }
      timeZones.set(key, tz);
      return tz;
    };

    const dueReminders = await storage.getDueReminders(now);
    console.log(`[ReminderProcessor] Found ${dueReminders.length} due reminders`);

    for (const reminder of dueReminders) {
      try {
        // Who the reminder is FOR. It used to notify `userId` — whoever created
        // it — so a reminder set for someone else went to the wrong person.
        const recipientId = (reminder as any).targetUserId || reminder.userId;

        await storage.updateReminder(reminder.id, reminder.companyId, { status: "processing" });

        if (reminder.sendInApp !== false) {
          await storage.createReminderNotification({
            reminderId: reminder.id,
            userId: recipientId,
            scheduledFor: new Date(),
            status: "pending",
            deliveryMethod: "in_app",
            title: `Reminder: ${reminder.title}`,
            body: reminder.description || undefined,
          });
        }

        // The reminder_notifications row above is a delivery log — nothing on
        // the web or the phone reads it. The bell's Notifications list, the live
        // socket update and the phone push all run off `notifications`, so a
        // reminder that only wrote the log went off silently (10 Nov 2026).
        if (reminder.companyId) {
          await notifyReminderFired({
            userId: recipientId,
            companyId: reminder.companyId,
            title: reminder.title,
            message: reminder.description,
            link: `/users/${recipientId}/reminders`,
            entityId: reminder.id,
            inApp: reminder.sendInApp !== false,
            push: reminder.sendPush !== false,
          });
        }

        if (reminder.sendEmail) {
          const user = await storage.getUser(recipientId);
          if (user?.email) {
            try {
              await sendReminderEmail({
                to: user.email,
                recipientName: user.firstName || user.email.split("@")[0],
                reminderTitle: reminder.title,
                reminderDescription: reminder.description || undefined,
                linkedItemType: reminder.linkedItemType || undefined,
                companyId: user.companyId ?? null,
              });
              await storage.createReminderNotification({
                reminderId: reminder.id,
                userId: recipientId,
                scheduledFor: new Date(),
                status: "delivered",
                deliveryMethod: "email",
                title: `Reminder: ${reminder.title}`,
                body: reminder.description || undefined,
              });
            } catch (emailError) {
              console.error(`[ReminderProcessor] Failed to email reminder ${reminder.id}:`, emailError);
            }
          }
        }

        // Recurrence. The old code looked for a `recurrencePattern` column that
        // does not exist, so every reminder — recurring or not — was completed
        // after one fire. These are the real columns.
        const nextDueAt = reminder.dueAt
          ? nextPersonalDueAt(
              {
                reminderType: reminder.reminderType,
                schedulePattern: (reminder as any).schedulePattern,
                scheduleDays: (reminder as any).scheduleDays,
                scheduleTime: (reminder as any).scheduleTime,
              },
              reminder.dueAt,
              await timeZoneFor(reminder.companyId),
            )
          : null;

        await storage.updateReminder(reminder.id, reminder.companyId,
          nextDueAt ? { dueAt: nextDueAt, status: "active" } : { status: "completed" });

        console.log(`[ReminderProcessor] Processed reminder ${reminder.id}: ${reminder.title}`);
      } catch (err) {
        console.error(`[ReminderProcessor] Error processing reminder ${reminder.id}:`, err);
        await storage.updateReminder(reminder.id, reminder.companyId, { status: "active" });
      }
    }

    // ── Business reminders ────────────────────────────────────────────────
    const activeBusinessReminders = await storage.getActiveBusinessReminders();

    for (const businessReminder of activeBusinessReminders) {
      try {
        const timeZone = await timeZoneFor(businessReminder.companyId);
        const zoned = zonedNow(now, timeZone);

        // Once per company-local day. Asking the notification rows rather than
        // a column keeps this true across restarts.
        const startOfCompanyDay = new Date(now.getTime() - zoned.minutes * 60 * 1000);
        const firedToday = await storage.hasBusinessReminderFiredSince(businessReminder.id, startOfCompanyDay);

        if (!businessReminderDue(businessReminder, zoned, firedToday)) continue;

        const companyUsers = await storage.getUsersByCompany(businessReminder.companyId);
        const { recipients, unresolvedTarget } = resolveBusinessRecipients(businessReminder, companyUsers as any);

        if (unresolvedTarget) {
          console.warn(
            `[ReminderProcessor] Business reminder ${businessReminder.id} targets "${unresolvedTarget}", ` +
            `which nothing on a user or role records — sending to everyone in the company. ` +
            `Re-target it at specific people or roles.`,
          );
        }
        if (recipients.length === 0) {
          console.warn(`[ReminderProcessor] Business reminder ${businessReminder.id} resolved to nobody — skipped.`);
          continue;
        }

        for (const user of recipients as any[]) {
          if (businessReminder.sendInApp !== false) {
            await storage.createReminderNotification({
              businessReminderId: businessReminder.id,
              userId: user.id,
              scheduledFor: new Date(),
              status: "pending",
              deliveryMethod: "in_app",
              title: businessReminder.title,
              body: businessReminder.description || undefined,
            });
          }

          await notifyReminderFired({
            userId: user.id,
            companyId: businessReminder.companyId,
            title: businessReminder.title,
            message: businessReminder.description,
            link: businessReminder.targetType === "timesheet" ? "/timesheets" : null,
            entityId: businessReminder.id,
            inApp: businessReminder.sendInApp !== false,
            push: businessReminder.sendPush !== false,
          });

          if (businessReminder.sendEmail && user.email) {
            try {
              await sendReminderEmail({
                to: user.email,
                recipientName: user.firstName || user.email.split("@")[0],
                reminderTitle: businessReminder.title,
                reminderDescription: businessReminder.description || undefined,
                linkedItemType: businessReminder.targetType || undefined,
                companyId: user.companyId ?? null,
              });
              await storage.createReminderNotification({
                businessReminderId: businessReminder.id,
                userId: user.id,
                scheduledFor: new Date(),
                status: "delivered",
                deliveryMethod: "email",
                title: businessReminder.title,
                body: businessReminder.description || undefined,
              });
            } catch (emailError) {
              console.error(`[ReminderProcessor] Failed to email business reminder ${businessReminder.id} to ${user.email}:`, emailError);
            }
          }
        }

        console.log(
          `[ReminderProcessor] Processed business reminder ${businessReminder.id}: ` +
          `${businessReminder.title} -> ${recipients.length} recipient(s)`,
        );
      } catch (err) {
        console.error(`[ReminderProcessor] Error processing business reminder ${businessReminder.id}:`, err);
      }
    }

    console.log("[ReminderProcessor] Reminder processing completed");
    
    await processInsuranceExpiryReminders();
    try {
      const { processAssetReminders } = await import("../services/assetReminders");
      await processAssetReminders();
    } catch (err) {
      console.error("[ReminderProcessor] Asset reminders failed:", err);
    }
    await processRecurringTaskTemplates();
    await processTimesheetOvertimeReminders();
    await cleanupArchivedContacts();
    await syncOverheadActualsNightly();

    try {
      const { pollXeroPurchaseOrderStatuses } = await import("./xeroPoStatusSync");
      await pollXeroPurchaseOrderStatuses();
    } catch (err) {
      console.error("[ReminderProcessor] Xero PO poll failed:", err);
    }
  } catch (error) {
    console.error("[ReminderProcessor] Error processing reminders:", error);
  } finally {
    isProcessorRunning = false;
  }
}

/**
 * Put a fired reminder where people see it, honouring the reminder's own
 * In-app and Push switches (`sendPush` was a column and a toggle in the form
 * that nothing read).
 *
 * - In-app: a bell notification plus a live update for any open tab.
 * - Push: the phone banner, skipped if the person has muted the Reminders
 *   group in their notification settings.
 *
 * Never throws — a failed notification must not stop the reminder being
 * rescheduled.
 */
async function notifyReminderFired(n: {
  userId: string;
  companyId: string;
  title: string;
  message?: string | null;
  link?: string | null;
  entityId: string;
  inApp: boolean;
  push: boolean;
}) {
  if (!n.inApp && !n.push) return;
  const row = {
    userId: n.userId,
    companyId: n.companyId,
    type: "reminder_due",
    title: `Reminder: ${n.title}`,
    message: n.message || null,
    link: n.link || null,
    entityType: "reminder",
    entityId: n.entityId,
  };
  try {
    if (n.inApp && n.push) {
      // storage.createNotification pushes to the phone as a side effect.
      const notification = await storage.createNotification(row);
      emitNotification(n.userId, notification);
    } else if (n.inApp) {
      const [notification] = await db.insert(notifications).values(row).returning();
      emitNotification(n.userId, notification);
    } else {
      const { sendPushForNotification } = await import("./pushNotifications");
      await sendPushForNotification({ ...row, id: n.entityId, isRead: false, readAt: null, createdAt: new Date(), createdByUserId: null } as any);
    }
  } catch (err) {
    console.error(`[ReminderProcessor] Failed to notify ${n.userId} of reminder ${n.entityId}:`, err);
  }
}

function calculateNextOccurrence(currentDue: Date, recurrence: any): Date | null {
  const interval = recurrence.interval || 1;
  const dueDate = new Date(currentDue);
  
  switch (recurrence.frequency) {
    case "daily":
      return addDays(dueDate, interval);
      
    case "weekly":
      if (recurrence.weekdays && recurrence.weekdays.length > 0) {
        const currentDay = dueDate.getDay();
        const sortedDays = [...recurrence.weekdays].sort((a: number, b: number) => a - b);
        const nextDayIndex = sortedDays.findIndex((d: number) => d > currentDay);
        
        if (nextDayIndex !== -1) {
          const daysUntilNext = sortedDays[nextDayIndex] - currentDay;
          return addDays(dueDate, daysUntilNext);
        } else {
          const daysUntilNext = 7 - currentDay + sortedDays[0];
          return addDays(dueDate, daysUntilNext + (interval - 1) * 7);
        }
      }
      return addWeeks(dueDate, interval);
      
    case "monthly":
      if (recurrence.monthDay) {
        const nextMonth = addMonths(dueDate, interval);
        nextMonth.setDate(recurrence.monthDay);
        return nextMonth;
      }
      return addMonths(dueDate, interval);
      
    default:
      return null;
  }
}

export function startReminderProcessor(intervalMinutes: number = 1) {
  if (processorInterval) {
    console.log("[ReminderProcessor] Already running, skipping start");
    return;
  }
  
  console.log(`[ReminderProcessor] Starting with ${intervalMinutes}-minute interval`);
  
  setTimeout(() => {
    processReminders().catch(console.error);
  }, 5000);
  
  processorInterval = setInterval(() => {
    processReminders().catch(console.error);
  }, intervalMinutes * 60 * 1000);
}

export function stopReminderProcessor() {
  if (processorInterval) {
    clearInterval(processorInterval);
    processorInterval = null;
    console.log("[ReminderProcessor] Stopped");
  }
}

export async function processInsuranceExpiryReminders() {
  const today = format(new Date(), 'yyyy-MM-dd');
  
  if (lastInsuranceCheckDate === today) {
    return;
  }
  
  console.log("[ReminderProcessor] Checking for expiring supplier insurances...");
  
  try {
    const companies = await storage.getAllCompanies();
    
    for (const company of companies) {
      try {
        const companySettings = await storage.getCompanySettings(company.id);
        const reminderRoleId = (companySettings as any)?.insuranceReminderRoleId;
        
        let assigneeUserId: string | null = null;
        if (reminderRoleId) {
          const usersWithRole = await storage.getUsersByRole(company.id, reminderRoleId);
          if (usersWithRole.length > 0) {
            assigneeUserId = usersWithRole[0].id;
          }
        }
        
        if (!assigneeUserId) {
          const allUsers = await storage.getUsersByCompany(company.id);
          const adminUser = allUsers.find(u => {
            const role = (u as any).role?.toLowerCase() || '';
            return role.includes('admin') || role.includes('general manage') || role.includes('owner');
          });
          if (adminUser) {
            assigneeUserId = adminUser.id;
          } else if (allUsers.length > 0) {
            assigneeUserId = allUsers[0].id;
          }
        }

        // Process legacy supplier insurances
        const expiringIn30Days = await storage.getExpiringInsurances(company.id, 30);
        const expiringIn7Days = await storage.getExpiringInsurances(company.id, 7);
        
        const expiring30NotYet7 = expiringIn30Days.filter(
          ins => !expiringIn7Days.some(i7 => i7.id === ins.id)
        );
        
        for (const insurance of expiring30NotYet7) {
          const existingTask = await storage.findTaskByReference(
            company.id,
            'insurance_expiry_30',
            insurance.id
          );
          
          if (!existingTask) {
            const supplier = await storage.getSupplierById(insurance.supplierId);
            const supplierName = supplier?.name || 'Unknown Supplier';
            const expiryDate = format(new Date(insurance.expiryDate!), 'dd/MM/yyyy');
            
            const description = `${insurance.insuranceType} insurance for ${supplierName} expires on ${expiryDate}. Please ensure the supplier provides updated insurance documentation.`;
            await storage.createTask({
              companyId: company.id,
              title: `Insurance Expiry Warning: ${supplierName} - ${insurance.insuranceType}`,
              // Tasks live in `notes`: `content` and `author` are NOT NULL. A
              // `description` key is silently dropped by Drizzle and the insert fails.
              content: description,
              contentText: description,
              author: 'System',
              status: 'todo',
              priority: 'low',
              dueDate: new Date(insurance.expiryDate!),
              assigneeId: assigneeUserId,
              assigneeIds: assigneeUserId ? [assigneeUserId] : [],
              referenceType: 'insurance_expiry_30',
              referenceId: insurance.id,
            });
            
            console.log(`[ReminderProcessor] Created 30-day expiry task for ${supplierName} - ${insurance.insuranceType}`);
          }
        }
        
        for (const insurance of expiringIn7Days) {
          const existingTask = await storage.findTaskByReference(
            company.id,
            'insurance_expiry_7',
            insurance.id
          );
          
          if (!existingTask) {
            const supplier = await storage.getSupplierById(insurance.supplierId);
            const supplierName = supplier?.name || 'Unknown Supplier';
            const expiryDate = format(new Date(insurance.expiryDate!), 'dd/MM/yyyy');
            
            const description = `${insurance.insuranceType} insurance for ${supplierName} expires on ${expiryDate}. Immediate action required to obtain updated documentation.`;
            await storage.createTask({
              companyId: company.id,
              title: `URGENT: Insurance Expiring Soon - ${supplierName} - ${insurance.insuranceType}`,
              content: description,
              contentText: description,
              author: 'System',
              status: 'todo',
              priority: 'high',
              dueDate: new Date(insurance.expiryDate!),
              assigneeId: assigneeUserId,
              assigneeIds: assigneeUserId ? [assigneeUserId] : [],
              referenceType: 'insurance_expiry_7',
              referenceId: insurance.id,
            });
            
            console.log(`[ReminderProcessor] Created 7-day URGENT expiry task for ${supplierName} - ${insurance.insuranceType}`);
          }
        }

        // Process contact-based supplier insurances (new system)
        const contactExpiringIn30Days = await storage.getExpiringContactInsurances(company.id, 30);
        const contactExpiringIn7Days = await storage.getExpiringContactInsurances(company.id, 7);
        
        const contactExpiring30NotYet7 = contactExpiringIn30Days.filter(
          ins => !contactExpiringIn7Days.some(i7 => i7.id === ins.id)
        );
        
        for (const insurance of contactExpiring30NotYet7) {
          const existingTask = await storage.findTaskByReference(
            company.id,
            'contact_insurance_expiry_30',
            insurance.id
          );
          
          if (!existingTask) {
            const contactName = insurance.contact.name || 'Unknown Supplier';
            const expiryDate = format(new Date(insurance.expiryDate!), 'dd/MM/yyyy');
            
            const description = `${insurance.insuranceType} insurance for ${contactName} expires on ${expiryDate}. Please ensure the supplier provides updated insurance documentation.`;
            await storage.createTask({
              companyId: company.id,
              title: `Insurance Expiry Warning: ${contactName} - ${insurance.insuranceType}`,
              content: description,
              contentText: description,
              author: 'System',
              status: 'todo',
              priority: 'low',
              dueDate: new Date(insurance.expiryDate!),
              assigneeId: assigneeUserId,
              assigneeIds: assigneeUserId ? [assigneeUserId] : [],
              referenceType: 'contact_insurance_expiry_30',
              referenceId: insurance.id,
            });
            
            console.log(`[ReminderProcessor] Created 30-day expiry task for contact ${contactName} - ${insurance.insuranceType}`);
          }
        }
        
        for (const insurance of contactExpiringIn7Days) {
          const existingTask = await storage.findTaskByReference(
            company.id,
            'contact_insurance_expiry_7',
            insurance.id
          );
          
          if (!existingTask) {
            const contactName = insurance.contact.name || 'Unknown Supplier';
            const expiryDate = format(new Date(insurance.expiryDate!), 'dd/MM/yyyy');
            
            const description = `${insurance.insuranceType} insurance for ${contactName} expires on ${expiryDate}. Immediate action required to obtain updated documentation.`;
            await storage.createTask({
              companyId: company.id,
              title: `URGENT: Insurance Expiring Soon - ${contactName} - ${insurance.insuranceType}`,
              content: description,
              contentText: description,
              author: 'System',
              status: 'todo',
              priority: 'high',
              dueDate: new Date(insurance.expiryDate!),
              assigneeId: assigneeUserId,
              assigneeIds: assigneeUserId ? [assigneeUserId] : [],
              referenceType: 'contact_insurance_expiry_7',
              referenceId: insurance.id,
            });
            
            console.log(`[ReminderProcessor] Created 7-day URGENT expiry task for contact ${contactName} - ${insurance.insuranceType}`);
          }
        }
      } catch (companyError) {
        console.error(`[ReminderProcessor] Error processing insurance expiry for company ${company.id}:`, companyError);
      }
    }
    
    lastInsuranceCheckDate = today;
    console.log("[ReminderProcessor] Insurance expiry check completed");
  } catch (error) {
    console.error("[ReminderProcessor] Error in insurance expiry check:", error);
  }
}

/**
 * Make each company's operational to-dos for today, just after its own
 * midnight. Checked at most once an hour; each company is done once per local
 * day. (It used to run on the server's date — UTC — which in Australia meant
 * mid-morning, and it made two weeks of copies at a time.)
 */
const recurringDoneFor = new Map<string, string>(); // companyId -> local YYYY-MM-DD done
let lastRecurringHourChecked: string | null = null;

export async function processRecurringTaskTemplates() {
  const hourKey = new Date().toISOString().slice(0, 13);
  if (lastRecurringHourChecked === hourKey) return;
  lastRecurringHourChecked = hourKey;

  try {
    const companies = await storage.getAllCompanies();
    let totalGenerated = 0;

    for (const company of companies) {
      try {
        const cfg = await storage.getSystemConfiguration(company.id).catch(() => undefined);
        const todayKey = zonedNow(new Date(), (cfg as any)?.timezone || "Australia/Sydney").dateKey;
        if (recurringDoneFor.get(company.id) === todayKey) continue;
        const result = await storage.generateRecurringTasks(company.id);
        recurringDoneFor.set(company.id, todayKey);
        if (result.generated || result.carried || result.removed) {
          console.log(`[ReminderProcessor] Repeats for company ${company.id}: ${result.generated} made, ${result.carried} carried, ${result.removed} removed`);
          totalGenerated += result.generated;
        }
      } catch (companyError) {
        console.error(`[ReminderProcessor] Error generating recurring tasks for company ${company.id}:`, companyError);
      }
    }
    if (totalGenerated) console.log(`[ReminderProcessor] Repeating to-dos made: ${totalGenerated}`);
  } catch (error) {
    console.error("[ReminderProcessor] Error in recurring task processing:", error);
  }
}

export async function processTimesheetOvertimeReminders() {
  try {
    const activeTimesheets = await storage.getAllActiveTimesheets();

    if (activeTimesheets.length === 0) return;

    // getAllActiveTimesheets is global, so the reminder settings have to be
    // resolved per timesheet-owner. Reading a single unscoped settings row let
    // one company's "reminders off" switch (or its threshold) silently govern
    // every other company's clocked-in users. One query, indexed by company.
    const settingsByCompany = new Map(
      (await storage.getAllCompanySettings())
        .filter((s) => s.companyId)
        .map((s) => [s.companyId as string, s]),
    );

    const now = new Date();
    let notified = 0;

    for (const ts of activeTimesheets) {
      if (!ts.clockInTime) continue;

      const clockIn = new Date(ts.clockInTime);
      const hoursElapsed = (now.getTime() - clockIn.getTime()) / (1000 * 60 * 60);

      const lastNotified = timesheetReminderSent.get(ts.id);
      if (lastNotified && (now.getTime() - lastNotified) < 60 * 60 * 1000) {
        continue;
      }

      try {
        const user = await storage.getUser(ts.userId);
        if (!user?.companyId) continue;

        // Each company's own reminder switch and threshold.
        const settings = settingsByCompany.get(user.companyId);
        if (!settings || !settings.timesheetReminderEnabled) continue;

        const thresholdHours = parseFloat(settings.timesheetReminderThresholdHours as string) || 10;
        if (hoursElapsed < thresholdHours) continue;

        const hoursStr = Math.floor(hoursElapsed).toString();

        await storage.createNotification({
          userId: ts.userId,
          companyId: user.companyId,
          type: "timesheet_overtime",
          title: "Timesheet still recording",
          message: `Your timesheet has been recording for over ${hoursStr} hours. Did you forget to clock out?`,
          link: "/timesheets",
          entityType: "timesheet",
          entityId: ts.id,
        });

        emitNotification(ts.userId, {
          type: "timesheet_overtime",
          title: "Timesheet still recording",
          message: `Your timesheet has been recording for over ${hoursStr} hours. Did you forget to clock out?`,
        });

        timesheetReminderSent.set(ts.id, now.getTime());
        notified++;
      } catch (err) {
        console.error(`[ReminderProcessor] Error sending overtime notification for timesheet ${ts.id}:`, err);
      }
    }

    if (notified > 0) {
      console.log(`[ReminderProcessor] Sent ${notified} timesheet overtime reminder(s)`);
    }

    for (const [tsId] of timesheetReminderSent) {
      if (!activeTimesheets.find(t => t.id === tsId)) {
        timesheetReminderSent.delete(tsId);
      }
    }
  } catch (error) {
    console.error("[ReminderProcessor] Error in timesheet overtime reminders:", error);
  }
}

export async function cleanupArchivedContacts() {
  const today = format(new Date(), "yyyy-MM-dd");
  if (lastArchivedContactCleanupDate === today) return;

  try {
    console.log("[ReminderProcessor] Checking for archived contacts older than 30 days...");
    const thirtyDaysAgo = addDays(new Date(), -30);
    const deleted = await storage.deleteArchivedContactsOlderThan(thirtyDaysAgo);
    lastArchivedContactCleanupDate = today;
    if (deleted > 0) {
      console.log(`[ReminderProcessor] Deleted ${deleted} archived contacts older than 30 days`);
    }
  } catch (error) {
    console.error("[ReminderProcessor] Error cleaning up archived contacts:", error);
  }
}

export async function syncOverheadActualsNightly() {
  const today = format(new Date(), "yyyy-MM-dd");
  if (lastOverheadActualsSyncDate === today) return;
  if (Date.now() - lastOverheadActualsAttemptMs < OVERHEAD_SYNC_RETRY_FLOOR_MS) return;
  lastOverheadActualsAttemptMs = Date.now();

  try {
    console.log("[ReminderProcessor] Running nightly overhead Xero sync...");
    // Lazy import to avoid circular deps
    const { db } = await import("../db");
    const { xeroConnections } = await import("@shared/schema");
    const { syncOverheadActualsForCompany } = await import("./syncOverheadActuals");
    const { syncOverheadAccountsForCompany } = await import("./syncOverheadAccounts");

    const allConnections = await db.select().from(xeroConnections);
    let totalSynced = 0;
    let totalDrifted = 0;
    let totalAccountsCreated = 0;
    let totalItemsCreated = 0;
    let totalMismatchedMonths = 0;
    let anyCompanyFailed = false;

    for (const connection of allConnections) {
      const companyId = connection.companyId;
      try {
        // Refresh the chart of accounts FIRST. The actuals pass can only write
        // figures for accounts it can map to an overhead item, so doing this
        // second would leave a brand-new Xero account unmapped for a further
        // day. This used to run only when someone pressed the button in the UI.
        const accountResult = await syncOverheadAccountsForCompany(companyId, connection.id);
        totalAccountsCreated += accountResult.created;

        const result = await syncOverheadActualsForCompany(companyId, connection.id);
        totalSynced += result.synced;
        totalDrifted += result.drifted;
        totalItemsCreated += result.itemsCreated;
        totalMismatchedMonths += result.mismatchedMonths.length;
      } catch (err) {
        anyCompanyFailed = true;
        console.error(`[ReminderProcessor] Overhead sync failed for company ${companyId}:`, err);
      }
    }

    // Only claim the day when every company got through. Marking it done after a
    // partial run is what let a half-finished sync sit until the next midnight:
    // confirmed months keep their stale values and nothing retries.
    if (anyCompanyFailed) {
      console.warn("[ReminderProcessor] Overhead sync had failures — leaving today unmarked so the next tick retries");
    } else {
      lastOverheadActualsSyncDate = today;
    }

    console.log(
      `[ReminderProcessor] Nightly overhead sync complete: ${totalSynced} records, ${totalDrifted} drifted, ` +
      `${totalAccountsCreated + totalItemsCreated} new accounts mapped, ${totalMismatchedMonths} month(s) not matching Xero`,
    );
  } catch (error) {
    console.error("[ReminderProcessor] Error in nightly overhead sync:", error);
  }
}
