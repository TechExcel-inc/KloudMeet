export const EAD_PILOT_WEB_ORIGIN = 'https://eadfm.com';
export const EAD_PILOT_WEB_URL = EAD_PILOT_WEB_ORIGIN;

export type EadPilotSetupState =
  | { status: 'serverUpdate' | 'signIn' | 'unavailable'; webUrl: string }
  | { status: 'connected'; webUrl: string; plan: { id: number; name: string } | null; productCount: number };
