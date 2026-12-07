import type { Metadata } from 'next';
import { DjView } from '@/components/dj/DjView';

export const metadata: Metadata = {
  title: 'DJ Mode',
  description: 'Mix two songs like a DJ: two decks with spinning records, waveforms, EQ, pitch and a crossfader. Free, in your browser.',
};

export default function DjPage() {
  return <DjView />;
}
