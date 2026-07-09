export interface AgendaEvent {
  id: string;
  userId: string;
  title: string;
  start: string;
  end: string | null;
  timezone: string;
  location: string | null;
  notes: string | null;
  status: 'confirmed' | 'cancelled';
  reminderMinutesBefore: number | null;
  source: 'whatsapp' | 'web';
  createdAt: string;
  updatedAt: string;
}
