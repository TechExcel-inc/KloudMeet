import { refreshTeamFlags } from '@/lib/useIsAccountAdmin';
import React, { useEffect, useState } from 'react';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import { useBillingEnabled } from '@/lib/billing/useBillingSummary';
import s from '../../styles/TeamSettings.module.css';

type Role = 'MEMBER' | 'OWNER' | 'ADMIN';
type Team = { id: number; name: string; company?: string; roleSync?: boolean; role: Role };
type Meeting = {
  id: number;
  title: string;
  startedAt: string;
  accountId: number | null;
  account?: { accountName: string };
  accessLevel: string;
};
type Overview = {
  id: number;
  teams: Team[];
  active: number;
  selected: number;
  people: { id: number; name: string; role: Role }[];
  meetings: Meeting[];
};
type Company = { id: string; name: string };
type Command = {
  action: string;
  target?: number;
  prior?: Role;
  from?: number | null;
  companyId?: string;
};

export function TeamSettingsPanel({ onOpenCompany }: { onOpenCompany?: () => void }) {
  const { t } = useI18n();
  const billing = useBillingEnabled();
  const [data, setData] = useState<Overview>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [code, setCode] = useState('');
  const [invite, setInvite] = useState('');
  const [companies, setCompanies] = useState<Company[]>([]);
  const [pending, setPending] = useState<{ command: Command; question: string }>();
  const team = data?.teams.find((row) => row.id === data.selected);
  const manager = team && team.role !== 'MEMBER';
  const role = (value: Role) => t('team.' + value);
  const api = '/api/account/teams';

  async function load(selected?: number) {
    const res = await authFetch(api + (selected ? '?team=' + selected : ''), { cache: 'no-store' });
    if (!res.ok) throw new Error();
    setData(await res.json());
  }
  async function run(command?: Command) {
    if (busy) return;
    setBusy(true);
    setPending(undefined);
    setMessage('');
    setInvite('');
    try {
      if (command?.action === 'admins') setMessage(t('settings.loadingSettings'));
      if (!command || command.action === 'show') return await load(command?.target);
      const join = command.action === 'join';
      const res = await authFetch(join ? '/api/account/join' : api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          join ? { joinCode: code.trim() } : { ...command, accountId: team?.id },
        ),
      });
      const result = await res.json();
      if (!res.ok) {
        setMessage(t(join ? 'team.badCode' : 'team.' + (result.error || 'unavailable')));
        return;
      }
      if (['link', 'sync', 'join'].includes(command.action)) refreshTeamFlags();
      if (result.code) setInvite(result.code);
      if (result.companies) setCompanies(result.companies);
      if (command.action === 'link') setCompanies([]);
      if (join) setCode('');
      await load(result.team || result.id || team?.id);
      setMessage(t(['sync', 'admins'].includes(command.action) ? 'team.synced' : 'team.saved'));
    } catch {
      setMessage(t('team.unavailable'));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load().catch(() => setMessage(t('team.unavailable')));
  }, [t]);
  const ask = (command: Command, question: string) => setPending({ command, question });

  return (
    <section className={s.panel}>
      <h3>{t('team.title')}</h3>
      <p>{t('team.about')}</p>
      {message && (
        <div role="status" className={s.notice}>
          {message}
        </div>
      )}
      {pending ? (
        <div className={s.confirm}>
          <strong>{pending.question}</strong>
          <p>{t('team.confirm.' + pending.command.action)}</p>
          <div className={s.row}>
            <button onClick={() => setPending(undefined)}>{t('common.cancel')}</button>
            <button className={s.primary} onClick={() => void run(pending.command)}>
              {t('team.confirm')}
            </button>
          </div>
        </div>
      ) : (
        <fieldset disabled={busy}>
          {team && data ? (
            <>
              <div className={s.card}>
                <div className={s.row}>
                  <select
                    aria-label={t('team.title')}
                    value={team.id}
                    onChange={(e) => void run({ action: 'show', target: Number(e.target.value) })}
                  >
                    {data.teams.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} · #{a.id}
                      </option>
                    ))}
                  </select>
                  <strong>{role(team.role)}</strong>
                </div>
                <p>{team.company ? 'Kloud · ' + team.company : t('team.local')}</p>
                {team.id === data.active ? (
                  <span className={s.badge}>✓ {t('team.default')}</span>
                ) : (
                  <button onClick={() => void run({ action: 'choose' })}>{t('team.choose')}</button>
                )}
              </div>
              <h4>
                {t('team.members')} · {data.people.length}
              </h4>
              {team.role === 'OWNER' && team.roleSync && (
                <button
                  onClick={() => ask({ action: 'admins' }, t('team.admins') + ' · ' + team.name)}
                >
                  {t('team.admins')}
                </button>
              )}
              {data.people.map((person) => (
                <div className={s.person} key={person.id}>
                  <span>
                    {person.name}
                    {person.id === data.id ? ' · ' + t('team.you') : ''}
                  </span>
                  {manager &&
                  person.id !== data.id &&
                  person.role !== 'OWNER' &&
                  (team.role === 'OWNER' || person.role === 'MEMBER') ? (
                    <select
                      aria-label={person.name}
                      value={person.role}
                      onChange={(e) => {
                        const action = e.target.value;
                        ask(
                          { action, target: person.id, prior: person.role },
                          person.name + ' · ' + t('team.' + action),
                        );
                      }}
                    >
                      <option value="MEMBER">{role('MEMBER')}</option>
                      {team.role === 'OWNER' && <option value="ADMIN">{role('ADMIN')}</option>}
                      <option value="REMOVE">{t('team.REMOVE')}</option>
                    </select>
                  ) : (
                    <b>{role(person.role)}</b>
                  )}
                </div>
              ))}
              {manager && (
                <button onClick={() => ask({ action: 'invite' }, t('team.invite'))}>
                  {t('team.invite')}
                </button>
              )}
              {invite && (
                <input
                  aria-label={t('team.invite')}
                  readOnly
                  value={invite}
                  onFocus={(e) => e.target.select()}
                />
              )}
              <details>
                <summary>{t('team.permissions')}</summary>
                <p>{t('team.rules')}</p>
                {manager && onOpenCompany && (
                  <button type="button" onClick={onOpenCompany}>{t('nav.companySettings')}</button>
                )}
                {billing && manager && <a href="/account/billing">{t('nav.planBilling')}</a>}
              </details>
              <details>
                <summary>{t('team.move')}</summary>
                <p>{t('team.moveHelp')}</p>
                {data.meetings.length === 0 && <p>{t('team.none')}</p>}
                {data.meetings.map((m) => (
                  <div key={m.id} className={s.person}>
                    <span>
                      {m.title || '#' + m.id}
                      <small>
                        {new Date(m.startedAt).toLocaleDateString()} ·{' '}
                        {m.account?.accountName ?? t('team.personal')} · {m.accessLevel}
                      </small>
                    </span>
                    <button
                      onClick={() =>
                        ask(
                          { action: 'move', target: m.id, from: m.accountId },
                          (m.title || '#' + m.id) +
                            ' · ' +
                            (m.account?.accountName ?? t('team.personal')) +
                            ' → ' +
                            team.name,
                        )
                      }
                    >
                      {t('team.transfer')}
                    </button>
                  </div>
                ))}
              </details>
            </>
          ) : (
            <p>{data ? t('team.empty') : t('settings.loadingSettings')}</p>
          )}
          <h4>{t('settings.kloudIntegration')}</h4>
          <p>{t('team.syncHelp')}</p>
          <button className={s.primary} onClick={() => void run({ action: 'sync' })}>
            {busy ? t('settings.loadingSettings') : t('team.sync')}
          </button>
          {companies.map((c) => (
            <div className={s.person} key={c.id}>
              <span>
                {c.name} · #{c.id}
              </span>
              <button
                onClick={() =>
                  ask({ action: 'link', companyId: c.id }, t('team.create') + ' · ' + c.name)
                }
              >
                {t('team.create')}
              </button>
            </div>
          ))}
          <h4>{t('team.join')}</h4>
          <div className={s.row}>
            <input
              placeholder={t('team.code')}
              aria-label={t('team.code')}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <button disabled={!code.trim()} onClick={() => void run({ action: 'join' })}>
              {t('team.join')}
            </button>
          </div>
        </fieldset>
      )}
    </section>
  );
}
