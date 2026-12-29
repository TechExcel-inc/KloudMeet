/** AI Play's topic page looks, and the look a company sets for its members. Shared by the page and the server. */

/** The look of AI Play's topic pages. Auto picks one per write; shuffle moves Auto along. */
export const TOPIC_LOOKS = ['business', 'neon', 'sketch', 'cinema', 'poster', 'editorial'] as const;
export type TopicLook = (typeof TOPIC_LOOKS)[number];
export type LookChoice = 'auto' | TopicLook;

export function isLookChoice(value: unknown): value is LookChoice {
  return value === 'auto' || TOPIC_LOOKS.includes(value as TopicLook);
}

/** The AI Play look a company sets for its members (board 25). `locked`: members may not switch. */
export interface CompanyPlayLook {
  look: LookChoice;
  locked: boolean;
}

/** The look choice that applies: the company's when it is locked or the person has not picked their
 * own; otherwise the person's. With no company look, the person's own, as before. */
export function pickLook(settings: { look: LookChoice; ownLook: boolean }, company: CompanyPlayLook | null | undefined):
  { choice: LookChoice; fromCompany: boolean } {
  if (company && (company.locked || !settings.ownLook)) return { choice: company.look, fromCompany: true };
  return { choice: settings.look, fromCompany: false };
}
