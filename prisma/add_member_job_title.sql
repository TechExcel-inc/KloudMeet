-- Migration: a person's job title (My Profile → Job title), shown under their name on AI Play's speaker plate.
-- Only adds one column; existing rows keep working unchanged (NULL = no title, the plate shows the name only).
ALTER TABLE `TeamMember`
    ADD COLUMN `jobTitle` VARCHAR(40) NULL;
