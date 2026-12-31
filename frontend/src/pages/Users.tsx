import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { LayoutDashboard, Pencil, Plus, Power, PowerOff, Search, UserPlus } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDate } from "../lib/format";
import {
  DEFAULT_USER_PERMISSIONS, PERMISSIONS, PERMISSION_LABELS, ROLE_LABEL, type Permission, type Role,
} from "../lib/roles";
import {
  Badge, Button, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, Select, TableSkeleton, showError,
} from "../components/ui";

type Account = {
  user_id: string;
  full_name: string;
  email: string;
  role: Role;
  account_status: "ACTIVE" | "INACTIVE";
  permissions: Permission[];
  last_login: string;
  is_you: boolean;
};

const USERS_KEY = ["users"] as const;

function RoleBadge({ role }: { role: Role }) {
  return <Badge tone={role === "ADMIN" ? "amber" : "slate"}>{ROLE_LABEL[role]}</Badge>;
}

function PermissionSummary({ a }: { a: Account }) {
  if (a.role === "ADMIN") return <span className="text-xs text-ink-500">All Permissions</span>;
  const names = a.permissions.map(p => PERMISSION_LABELS[p].label).join(", ");
  return <span className="text-xs text-ink-600" title={names || "No Permissions"}>{a.permissions.length} of {PERMISSIONS.length}{a.permissions.length === 0 && " (None)"}</span>;
}

/** What the person being edited would be asked to confirm. */
type Pending =
  | { kind: "deactivate"; account: Account }
  | { kind: "role"; account: Account; role: Role; name: string; permissions: Permission[] };

export default function UsersPage() {
  const queryClient = useQueryClient();
  const { user: me, viewOnly, isParent, openUser } = useAuth();
  const [opening, setOpening] = useState("");
  const openPanel = async (id: string) => { setOpening(id); await openUser(id); setOpening(""); };
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [editing, setEditing] = useState<Account | "new" | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const q = useQuery({ queryKey: USERS_KEY, queryFn: () => api<Account[]>("listUsers", {}) });
  const done = (message: string) => { toast.success(message); void queryClient.invalidateQueries(); };

  const create = useMutation({
    mutationFn: (v: { email: string; full_name: string; role: Role; permissions: Permission[] }) => api<Account>("createUser", v),
    onSuccess: a => { setEditing(null); done(`${a.email} can now sign in.`); },
    onError: showError,
  });
  const update = useMutation({
    mutationFn: (v: { email: string; full_name: string; role: Role; permissions: Permission[] }) => api<Account>("updateUser", v),
    onSuccess: a => { setEditing(null); setPending(null); done(`Saved ${a.email}.`); },
    onError: err => { setPending(null); showError(err); },
  });
  const setStatus = useMutation({
    mutationFn: (v: { email: string; on: boolean }) => api<Account>(v.on ? "activateUser" : "deactivateUser", { email: v.email }),
    onSuccess: (a, v) => { setPending(null); done(v.on ? `${a.email} is active again.` : `${a.email} was deactivated.`); },
    onError: err => { setPending(null); showError(err); },
  });

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (q.data ?? []).filter(a =>
      (!roleFilter || a.role === roleFilter) && (!statusFilter || a.account_status === statusFilter) &&
      (!s || `${a.full_name} ${a.email}`.toLowerCase().includes(s)));
  }, [q.data, search, roleFilter, statusFilter]);

  return (
    <>
      <PageHeader
        dark
        title="User Management"
        description="Add people, choose what each person can do, and switch accounts off. Everyone signs in with their email and creates their own password."
        actions={!viewOnly && <Button variant="primary" icon={<UserPlus className="h-4 w-4" />} onClick={() => setEditing("new")}>Add User</Button>}
      />

      <div className="card-dark relative mb-3 flex flex-col gap-2 overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 p-3 sm:flex-row">
        <div className="relative flex-1">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
          <Input aria-label="Search users" className="pl-9" placeholder="Search by name or email" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <Select aria-label="Role" className="sm:w-44" value={roleFilter} onChange={e => setRoleFilter(e.target.value)}>
          <option value="">All Roles</option>
          <option value="ADMIN">Administrators</option>
          <option value="USER">Users</option>
        </Select>
        <Select aria-label="Account status" className="sm:w-44" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
          <option value="">Any Status</option>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
        </Select>
      </div>

      <section className="card-dark relative overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 text-white shadow-card">
        {q.isPending ? <TableSkeleton rows={5} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : rows.length === 0 ? (
          <EmptyState
            title={q.data.length ? "No One Matches" : "No Accounts Yet"}
            message={q.data.length ? "Try a different search or filter." : "Add the first person who should be able to sign in."}
            action={!q.data.length && !viewOnly ? <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing("new")}>Add User</Button> : undefined}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-ink-200 bg-ink-50 text-[12px] font-semibold text-ink-500">
                <tr>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-3 py-3 font-medium">Role</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-3 py-3 font-medium">Permissions</th>
                  <th className="px-3 py-3 font-medium">Last Login</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {rows.map(a => (
                  <tr key={a.email} className="hover:bg-ink-50/70">
                    <td className="px-4 py-3">
                      <div className="font-medium text-ink-900">{a.full_name || a.email.split("@")[0]}{a.is_you && <span className="ml-2 text-xs font-normal text-ink-400">(You)</span>}</div>
                      <div className="text-xs text-ink-500">{a.email}</div>
                    </td>
                    <td className="px-3 py-3"><RoleBadge role={a.role} /></td>
                    <td className="px-3 py-3"><Badge tone={a.account_status === "ACTIVE" ? "green" : "red"}>{a.account_status === "ACTIVE" ? "Active" : "Inactive"}</Badge></td>
                    <td className="px-3 py-3"><PermissionSummary a={a} /></td>
                    <td className="whitespace-nowrap px-3 py-3 text-ink-600">{a.last_login ? formatDate(a.last_login) : <span className="text-ink-400">Never</span>}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1.5">
                      {isParent && a.role === "USER" && a.account_status === "ACTIVE" && a.user_id && (
                        <Button size="sm" icon={<LayoutDashboard className="h-3.5 w-3.5" />} loading={opening === a.user_id} disabled={Boolean(opening)} onClick={() => void openPanel(a.user_id)}>Open Panel</Button>
                      )}
                      <div className={viewOnly ? "hidden" : "flex justify-end gap-1.5"}>
                        <Button size="sm" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEditing(a)}>Edit</Button>
                        {a.account_status === "ACTIVE"
                          ? <Button size="sm" variant="danger-outline" icon={<PowerOff className="h-3.5 w-3.5" />} onClick={() => setPending({ kind: "deactivate", account: a })}>Deactivate</Button>
                          : <Button size="sm" icon={<Power className="h-3.5 w-3.5" />} loading={setStatus.isPending && setStatus.variables?.email === a.email} onClick={() => setStatus.mutate({ email: a.email, on: true })}>Activate</Button>}
                      </div>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="mt-3 rounded-xl bg-forest-900/90 px-3 py-2 text-xs font-medium text-[#f4efe0] ring-1 ring-gold-500/25">
        A user sees only the leads, searches and runs that belong to them. Existing leads without an owner stay with administrators until they are assigned.
      </p>

      {editing && (
        <EditDialog
          account={editing === "new" ? null : editing}
          saving={create.isPending || update.isPending}
          onClose={() => setEditing(null)}
          onCreate={v => create.mutate(v)}
          onUpdate={(account, v) => {
            // Changing a role is confirmed first.
            if (v.role !== account.role) setPending({ kind: "role", account, ...v });
            else update.mutate({ email: account.email, full_name: v.name, role: v.role, permissions: v.permissions });
          }}
        />
      )}

      <ConfirmDialog
        open={pending?.kind === "deactivate"}
        onClose={() => setPending(null)}
        danger
        title="Deactivate this account?"
        confirmLabel="Deactivate"
        loading={setStatus.isPending}
        onConfirm={() => pending?.kind === "deactivate" && setStatus.mutate({ email: pending.account.email, on: false })}
        message={pending?.kind === "deactivate" ? <>
          <b>{pending.account.email}</b> will be signed out and cannot sign in again until you activate the account. Their leads and settings are kept.
          {pending.account.email === me?.email && <> This is <b>Your Own</b> account.</>}
        </> : null}
      />
      <ConfirmDialog
        open={pending?.kind === "role"}
        onClose={() => setPending(null)}
        danger={pending?.kind === "role" && pending.role === "ADMIN"}
        title="Change this role?"
        confirmLabel="Change Role"
        loading={update.isPending}
        onConfirm={() => pending?.kind === "role" && update.mutate({ email: pending.account.email, full_name: pending.name, role: pending.role, permissions: pending.permissions })}
        message={pending?.kind === "role" ? <>
          <b>{pending.account.email}</b> changes from {ROLE_LABEL[pending.account.role]} to <b>{ROLE_LABEL[pending.role]}</b>.
          {pending.role === "ADMIN"
            ? " An administrator can see every lead and manage all accounts."
            : " They lose access to User Management and system settings, and see only their own data."}
          {pending.account.email === me?.email && <> This is <b>Your Own</b> account. The last active administrator cannot be changed.</>}
        </> : null}
      />
    </>
  );
}

function EditDialog({ account, saving, onClose, onCreate, onUpdate }: {
  account: Account | null;
  saving: boolean;
  onClose: () => void;
  onCreate: (v: { email: string; full_name: string; role: Role; permissions: Permission[] }) => void;
  onUpdate: (a: Account, v: { name: string; role: Role; permissions: Permission[] }) => void;
}) {
  const [email, setEmail] = useState(account?.email ?? "");
  const [name, setName] = useState(account?.full_name ?? "");
  const [role, setRole] = useState<Role>(account?.role ?? "USER");
  const [perms, setPerms] = useState<Permission[]>(account && account.role === "USER" ? account.permissions : DEFAULT_USER_PERMISSIONS);
  const [error, setError] = useState("");
  const isAdmin = role === "ADMIN";

  const toggle = (p: Permission) => setPerms(cur => (cur.includes(p) ? cur.filter(x => x !== p) : [...cur, p]));
  const submit = () => {
    const e = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { setError("Enter a valid email address."); return; }
    setError("");
    if (account) onUpdate(account, { name: name.trim(), role, permissions: perms });
    else onCreate({ email: e, full_name: name.trim(), role, permissions: perms });
  };

  return (
    <Dialog
      open
      onClose={saving ? () => {} : onClose}
      title={account ? "Edit User" : "Add User"}
      description={account ? account.email : "They sign in with this email and create their own password."}
      size="lg"
      footer={<>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="primary" onClick={submit} loading={saving}>{account ? "Save Changes" : "Add User"}</Button>
      </>}
    >
      <form onSubmit={e => { e.preventDefault(); submit(); }} className="space-y-4" noValidate>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Full Name">{id => <Input id={id} value={name} maxLength={80} onChange={e => setName(e.target.value)} placeholder="Optional" />}</Field>
          <Field label="Email" error={error}>
            {id => <Input id={id} type="email" value={email} disabled={Boolean(account)} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" autoFocus={!account} />}
          </Field>
        </div>
        <Field label="Role" hint={isAdmin ? "Administrators have every permission and can see all data." : "Users see only their own leads, searches and runs."}>
          {id => (
            <Select id={id} value={role} onChange={e => setRole(e.target.value as Role)}>
              <option value="USER">User</option>
              <option value="ADMIN">Administrator</option>
            </Select>
          )}
        </Field>
        <fieldset disabled={isAdmin} className="min-w-0">
          <legend className="mb-1.5 text-[13px] font-medium text-ink-700">Permissions</legend>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {PERMISSIONS.map(p => {
              const on = isAdmin || perms.includes(p);
              return (
                <label key={p} className={"flex cursor-pointer items-start gap-2.5 rounded-control border px-3 py-2 text-sm transition-colors " + (on ? "border-brand-200 bg-brand-50/60" : "border-ink-200 bg-white hover:bg-ink-50") + (isAdmin ? " cursor-default opacity-70" : "")}>
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--color-forest-700)]" checked={on} onChange={() => toggle(p)} />
                  <span className="min-w-0">
                    <span className="block font-medium text-ink-800">{PERMISSION_LABELS[p].label}</span>
                    <span className="block text-xs text-ink-500">{PERMISSION_LABELS[p].hint}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        {/* Enter submits the form from a text field */}
        <button type="submit" className="hidden" tabIndex={-1} aria-hidden />
      </form>
    </Dialog>
  );
}
