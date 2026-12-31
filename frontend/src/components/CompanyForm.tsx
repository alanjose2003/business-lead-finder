import { useState, type ChangeEvent, type FormEvent } from "react";
import { Building2, FileText, Mail, MapPin, Phone, Tag, User } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../lib/api";
import { useLock } from "../lib/hooks";
import { Button, Dialog, showError } from "./ui";
import { IconField, SectionTitle, goldButton } from "./CompanyFields";
import LogoField from "./LogoField";

/** Add a company. Editing is done in the company's info popup (CompanyInfo). */
export default function CompanyForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ company_name: "", display_name: "", logo_url: "", admin_name: "", admin_email: "", phone: "", address: "", notes: "" });
  const save = useMutation({
    mutationFn: () => api("createCompany", f),
    onSuccess: () => { toast.success("Company added."); onSaved(); },
    onError: showError,
  });
  const bind = (key: keyof typeof f) => ({ value: f[key], onChange: (e: ChangeEvent<HTMLInputElement>) => setF({ ...f, [key]: e.target.value }) });
  const once = useLock();
  const submit = (e: FormEvent) => { e.preventDefault(); once(done => save.mutate(undefined, { onSettled: done })); };
  return (
    <Dialog open onClose={onClose} title="Add Company" premium
      footer={<>
        <Button type="button" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="add-company" loading={save.isPending} className={goldButton}>Add Company</Button>
      </>}>
      <form id="add-company" onSubmit={submit} className="space-y-2.5">
        <LogoField value={f.logo_url} name={f.company_name} onChange={logo_url => setF(old => ({ ...old, logo_url }))} />
        <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2">
          <SectionTitle>Company</SectionTitle>
          <IconField icon={Building2} label="Company Name" required minLength={2} maxLength={80} {...bind("company_name")} />
          <IconField icon={Tag} label="Display Name" optional maxLength={80} {...bind("display_name")} />
          <IconField icon={Phone} label="Phone Number" required type="tel" maxLength={20} pattern={"\\+?[0-9 \\(\\)\\-]{6,20}"} {...bind("phone")} />
          <IconField icon={MapPin} label="Address" required maxLength={250} {...bind("address")} />
          <IconField icon={FileText} label="Notes" optional wide maxLength={500} {...bind("notes")} />
          <SectionTitle>Administrator</SectionTitle>
          <IconField icon={User} label="Name" maxLength={80} aria-label="Administrator name" {...bind("admin_name")} />
          <IconField icon={Mail} label="Email" required type="email" maxLength={120} aria-label="Administrator email" {...bind("admin_email")} />
        </div>
      </form>
    </Dialog>
  );
}
