'use client';

import s from '@/styles/Replay.module.css';
import { useI18n } from '@/lib/i18n';
import { isWritingLanguage, WRITING_LANGUAGES, type WritingLanguage } from '@/lib/replayWriting';

export function WritingLanguageSelect({
  value,
  onChange,
}: {
  value: WritingLanguage;
  onChange: (language: WritingLanguage) => void;
}) {
  const { t } = useI18n();
  return (
    <select
      value={value}
      onChange={(event) => {
        const language = event.target.value;
        if (isWritingLanguage(language)) onChange(language);
      }}
    >
      {WRITING_LANGUAGES.map((language) => (
        <option key={language} value={language}>
          {t(`replay.write.language.${language}`)}
        </option>
      ))}
    </select>
  );
}

export function PlaybackLanguages({
  languages,
  onChange,
}: {
  languages: string[];
  onChange: (languages: string[]) => void;
}) {
  const { t } = useI18n();
  return (
    <div className={s.writingChecks} role="group" aria-label={t('replay.write.saved.languages')}>
      <strong>{t('replay.write.saved.languages')}</strong>
      <small className={s.muted}>{t('replay.write.saved.hint')}</small>
      <div className={s.languageGrid}>
        {WRITING_LANGUAGES.filter((lang) => lang !== 'auto').map((lang) => (
          <label key={lang}>
            <input
              type="checkbox"
              checked={languages.includes(lang)}
              onChange={(event) =>
                onChange(
                  event.target.checked ? [...languages, lang] : languages.filter((l) => l !== lang),
                )
              }
            />
            {t('replay.write.language.' + lang)}
          </label>
        ))}
      </div>
    </div>
  );
}
