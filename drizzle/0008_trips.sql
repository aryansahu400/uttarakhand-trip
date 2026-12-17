-- Two trips: every expense and settlement now belongs to one (ids from lib/trips.ts). Every statement is
-- idempotent because the neon-http migrator runs without a transaction and a build can fail after this ran.
-- Purely additive (the default keeps saves from pages still open on the previous release working). Never edit
-- this file once any build has run it; add 0009 instead.
--
-- The old "naveen_payment" column is deliberately left in the table (the app no longer reads or writes it), so
-- nothing recorded is lost and the previous release keeps working while this one builds.
ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "trip" text DEFAULT 't1' NOT NULL;--> statement-breakpoint
ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "trip" text DEFAULT 't1' NOT NULL;--> statement-breakpoint
-- Everything recorded so far stays on the first trip ("t1"), except entries that involve Riya, Rashi or Amisha and
-- none of Krish, Tejas, Anshul, Shlok, Sarthak, Krishnam: those can only belong to the second trip ("t2").
-- Entries that mix people from both trips can't be assigned by a rule and stay on "t1".
UPDATE "expenses" SET "trip" = 't2'
WHERE "trip" = 't1'
  AND ("paid_by" IN ('Riya', 'Rashi', 'Amisha')
    OR coalesce("owed_to", '') IN ('Riya', 'Rashi', 'Amisha')
    OR "split_among" ?| array['Riya', 'Rashi', 'Amisha'])
  AND NOT ("paid_by" IN ('Krish', 'Tejas', 'Anshul', 'Shlok', 'Sarthak', 'Krishnam')
    OR coalesce("owed_to", '') IN ('Krish', 'Tejas', 'Anshul', 'Shlok', 'Sarthak', 'Krishnam')
    OR "split_among" ?| array['Krish', 'Tejas', 'Anshul', 'Shlok', 'Sarthak', 'Krishnam']);--> statement-breakpoint
UPDATE "settlements" SET "trip" = 't2'
WHERE "trip" = 't1'
  AND ("from_person" IN ('Riya', 'Rashi', 'Amisha') OR "to_person" IN ('Riya', 'Rashi', 'Amisha'))
  AND NOT ("from_person" IN ('Krish', 'Tejas', 'Anshul', 'Shlok', 'Sarthak', 'Krishnam')
    OR "to_person" IN ('Krish', 'Tejas', 'Anshul', 'Shlok', 'Sarthak', 'Krishnam'));
