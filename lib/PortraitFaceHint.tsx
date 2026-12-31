'use client';

import { AlertTriangle, Check } from 'lucide-react';
import { useI18n } from './i18n';
import type { FaceVerdict } from './portraitFace';
import fs from '../styles/PortraitFace.module.css';

export const faceAnchor = fs.anchor;

/** "Photo only" on a thumbnail whose photo can't lip sync; nothing on one that can (board 28C). */
export function FaceBadge({ verdict }: { verdict: FaceVerdict | undefined }) {
  const { t } = useI18n();
  if (!verdict || verdict === 'ok') return null;
  const reason = t('portraits.face.reason.' + verdict);
  return <span className={fs.badge} title={reason} aria-label={t('portraits.face.photoOnly') + ' · ' + reason}>
    {t('portraits.face.photoOnly')}
  </span>;
}

/**
 * The line under a photo: `save` for a photo about to be saved (also says when it can lip sync),
 * `crop` while cropping, `pick` for the portrait chosen for a write.
 */
export function FaceHint({ verdict, use }: { verdict: FaceVerdict | undefined; use: 'save' | 'crop' | 'pick' }) {
  const { t } = useI18n();
  if (!verdict || (verdict === 'ok' && use === 'pick')) return null;
  if (verdict === 'ok') {
    return <p className={`${fs.hint} ${fs.ready}`} role="status"><Check aria-hidden="true" />{t('portraits.face.ready')}</p>;
  }
  const reason = t('portraits.face.reason.' + verdict);
  return <p className={fs.hint} role="status">
    <AlertTriangle aria-hidden="true" />
    {t('portraits.face.' + use, { reason })}
  </p>;
}
