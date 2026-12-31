-- Migration: company AI Play style (Company settings → AI Play).
-- Only adds two columns; existing rows keep working unchanged (no style set = everyone keeps their own).

-- The look a company's members play AI Play and export videos in: 'auto' or one of the six looks.
-- NULL means the company has not chosen one, and each person's own choice applies as before.
-- playLookMembersChoose: whether members may switch to their own look (off = everyone uses the company's).
ALTER TABLE `KloudMeetAccount`
    ADD COLUMN `playLook` VARCHAR(16) NULL,
    ADD COLUMN `playLookMembersChoose` BOOLEAN NOT NULL DEFAULT false;
