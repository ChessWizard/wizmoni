import { notFound } from 'next/navigation';
import { meetingDetail } from '@/services/bots/meetings';
import { botById } from '@/services/bots/repo';
import { loadConsoleFeature } from '@/features/access/load';
import { MeetingView } from '@/features/bots/components/meeting-view';

export default async function BotMeetingPage({ params }: { params: Promise<{ id: string; mid: string }> }) {
  await loadConsoleFeature('bots.meetings');
  const { id, mid } = await params;
  const [bot, meeting] = await Promise.all([botById(id), meetingDetail(id, mid)]);
  if (!bot || !meeting) notFound();
  return <MeetingView data={{ bot: { id: bot.id, name: bot.name }, meeting }} />;
}
