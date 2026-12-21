import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { meetingDetail } from '@/services/bots/meetings';
import { botById } from '@/services/bots/repo';
import { MeetingView } from '@/features/bots/components/meeting-view';

export default async function BotMeetingPage({ params }: { params: Promise<{ id: string; mid: string }> }) {
  const user = await requireUser();
  const access = await accessFor(user, user.role);
  if (!permits(access, 'bots', 'view')) notFound();
  const { id, mid } = await params;
  const [bot, meeting] = await Promise.all([botById(id), meetingDetail(id, mid)]);
  if (!bot || !meeting) notFound();
  return <MeetingView data={{ bot: { id: bot.id, name: bot.name }, meeting }} />;
}
