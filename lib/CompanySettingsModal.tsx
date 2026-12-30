'use client';

import dynamic from 'next/dynamic';

export const CompanySettingsModal = dynamic(
  () => import('@/app/account/company/CompanyPageClient').then((module) => module.CompanyPageClient),
  { ssr: false },
);
