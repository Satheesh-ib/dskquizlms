-- Migration 007: Add contact fields to employers table
ALTER TABLE employers
  ADD COLUMN IF NOT EXISTS contact_email   VARCHAR(255),
  ADD COLUMN IF NOT EXISTS contact_phone   VARCHAR(30),
  ADD COLUMN IF NOT EXISTS contact_person  VARCHAR(120);
