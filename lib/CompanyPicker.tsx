'use client';

import { useI18n } from './i18n';
import css from '@/styles/Billing.module.css';
import cs from '@/styles/CompanySettings.module.css';

export function CompanyPicker({ companies, value, onChange, disabled }: {
  companies: { id: number; name: string }[];
  value: number;
  onChange: (id: number) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  if (companies.length < 2) return null;
  const selected = companies.find(company => company.id === value) ?? companies[0];
  return (
    <label className={cs.companyPick}>
      <span className={css.small}>{t('company.company')}</span>
      <select className={cs.select} value={value} disabled={disabled}
        title={selected.name}
        onChange={event => onChange(Number(event.target.value))}>
        {companies.map(company => (
          <option key={company.id} title={company.name} value={company.id}>{company.name}</option>
        ))}
      </select>
      <span aria-hidden="true" className={cs.selectedCompany}>{selected.name}</span>
    </label>
  );
}
