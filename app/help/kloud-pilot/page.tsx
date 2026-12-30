import type { Metadata } from 'next';
import { PilotHelpPage } from './PilotHelpPage';

export const metadata: Metadata = {
  title: 'How to open Kloud Pilot · Kloud Meet',
  description: 'Open the Kloud Pilot plugin in Claude Code or Codex so Kloud Meet can hand meetings to it.',
};

export default function Page() {
  return <PilotHelpPage />;
}
