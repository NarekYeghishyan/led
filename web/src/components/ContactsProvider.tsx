'use client';
/** Puts the admin "Контакты" values into lib/contacts.ts for every client component (set during render, before children). */
import { setContacts, type Contacts } from '@/lib/contacts';

export function ContactsProvider({ c, children }: { c: Contacts; children: React.ReactNode }) {
  setContacts(c);
  return <>{children}</>;
}
