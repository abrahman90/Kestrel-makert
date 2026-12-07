-- Add optimistic locking version column to drawings so concurrent edits return 409 Conflict

ALTER TABLE drawings
    ADD COLUMN version BIGINT NOT NULL DEFAULT 0;
