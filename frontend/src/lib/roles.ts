/** Roles and permissions. The server decides them (Apps Script, Users.js); this file only names them for the screens. */

export type Role = "ADMIN" | "USER";

export const PERMISSIONS = [
  "VIEW_OVERVIEW", "SEARCH_LEADS", "VIEW_LEADS", "EDIT_LEADS", "MANAGE_STATUSES", "MANAGE_FILTERS",
  "MANAGE_SEARCH_CONFIG", "RUN_AUTOMATION", "VIEW_EXECUTION_HISTORY", "ACCESS_WHATSAPP",
  "MANAGE_USERS", "MANAGE_GLOBAL_SETTINGS",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<Permission, { label: string; hint: string }> = {
  VIEW_OVERVIEW: { label: "View Overview", hint: "The Overview dashboard with their own numbers." },
  SEARCH_LEADS: { label: "Search for Businesses", hint: "Find places and look at their own saved searches." },
  VIEW_LEADS: { label: "View Leads", hint: "Open their own leads and review items." },
  EDIT_LEADS: { label: "Edit Leads", hint: "Change status, contact details, remarks and follow-ups; delete their own leads." },
  MANAGE_STATUSES: { label: "Manage Own Statuses", hint: "Add and delete their own custom lead statuses." },
  MANAGE_FILTERS: { label: "Manage Saved Filters", hint: "Save and delete their own filters." },
  MANAGE_SEARCH_CONFIG: { label: "Manage Searches", hint: "Create, edit and delete their own searches." },
  RUN_AUTOMATION: { label: "Run Searches", hint: "Start and stop their own searches." },
  VIEW_EXECUTION_HISTORY: { label: "View Execution History", hint: "See the runs of their own searches." },
  ACCESS_WHATSAPP: { label: "WhatsApp Business Inbox", hint: "Shows every chat on the shared business number, not only their own leads." },
  MANAGE_USERS: { label: "Manage Users", hint: "Add, edit and switch off accounts." },
  MANAGE_GLOBAL_SETTINGS: { label: "System Settings", hint: "Automation, schedule, quotas, social discovery, clearing history." },
};

/** What a new user gets (matches USER_DEFAULT_PERMISSIONS in Users.js). */
export const DEFAULT_USER_PERMISSIONS: Permission[] = [
  "VIEW_OVERVIEW", "SEARCH_LEADS", "VIEW_LEADS", "EDIT_LEADS", "MANAGE_STATUSES", "MANAGE_FILTERS", "MANAGE_SEARCH_CONFIG", "RUN_AUTOMATION",
];

export const ROLE_LABEL: Record<Role, string> = { ADMIN: "Administrator", USER: "User" };

/** The answer of the getCurrentUser action. */
export type CurrentUser = {
  user_id: string;
  full_name: string;
  email: string;
  role: Role;
  account_status: "ACTIVE" | "INACTIVE";
  permissions: Permission[];
  last_login: string;
};

export type Workspace = { company_id: string; name: string; logo_url: string; role: string; status: "ACTIVE" | "INACTIVE" | "PROVISIONING" };

/** The answer of the getSessionContext action: who you are, what you may do here, and which companies you may open. */
export type SupportContact = { name: string; phone: string; address: string };
export type SessionContext = {
  /** Creztio's contact details; older servers do not send them. */
  support?: SupportContact;
  /** True when this account answers complaints; absent on servers without support messages. */
  support_desk?: boolean;
  /** The account's ID in this company (CRZ-001); absent on older servers. */
  user_code?: string;
  platform_role: "SUPER_ADMIN" | "COMPANY_ADMIN" | "COMPANY_USER";
  role: Role;
  permissions: Permission[];
  email: string;
  full_name: string;
  tenancy: boolean;
  landing: "parent" | "company" | "select";
  company_id: string;
  company_name: string;
  /** user_id of the user whose panel the parent is working in; absent from older servers. */
  acting_as?: string;
  view_only: boolean;
  shared_features: boolean;
  workspaces: Workspace[];
};

/** Permissions that change data: refused on screen when the workspace is read-only (the server refuses them anyway). */
export const WRITE_PERMISSIONS: Permission[] = ["EDIT_LEADS", "MANAGE_STATUSES", "MANAGE_FILTERS", "MANAGE_SEARCH_CONFIG", "RUN_AUTOMATION", "MANAGE_GLOBAL_SETTINGS", "ACCESS_WHATSAPP"];
/** Permissions for the features that still have one global setup (WhatsApp, automation): first company only. */
export const SHARED_PERMISSIONS: Permission[] = ["ACCESS_WHATSAPP", "MANAGE_GLOBAL_SETTINGS"];

/** Plain-language text for the codes the server sends when sign-in is refused. */
export function accessMessage(code: string | undefined, fallback: string): string {
  switch (code) {
    case "NOT_ADMIN": return "Unauthorized admin access. This account is not an administrator.";
    case "NO_WORKSPACE": return "Your account does not have access to any company workspace. Please contact your administrator.";
    case "COMPANY_INACTIVE": return "Access to this company is currently disabled. Please contact Creztio.";
    case "NOT_APPROVED": return "This account has not been approved yet. Ask an administrator to add you.";
    case "ACCOUNT_INACTIVE": return "This account has been deactivated. Ask an administrator to switch it back on.";
    case "FORBIDDEN": return "This account is not allowed to use this dashboard.";
    default: return fallback;
  }
}

/** The first page a person may open, used when they cannot open the Overview. */
export function homePath(can: (p: Permission) => boolean): string {
  if (can("VIEW_OVERVIEW")) return "/";
  if (can("VIEW_LEADS")) return "/leads";
  if (can("SEARCH_LEADS")) return "/configs";
  if (can("VIEW_EXECUTION_HISTORY")) return "/executions";
  return "/settings";
}
