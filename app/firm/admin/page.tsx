import { redirect } from 'next/navigation';

export default function FirmAdminRedirectPage() {
  redirect('/firm/dashboard');
}
