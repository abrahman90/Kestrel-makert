import React, { useState } from 'react';
import { Mail, CheckCircle2 } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Reveal } from '../components/ui/Reveal';

export function Contact() {
  const [submitted, setSubmitted] = useState(false);

  return (
    <section className="mx-auto max-w-2xl px-4 py-16 sm:px-6 sm:py-24">
      <Reveal>
        <div className="space-y-4">
          <span className="inline-flex items-center gap-2 rounded-[var(--k-radius-pill)] border border-[var(--k-border-strong)] bg-[var(--k-surface)] px-3 py-1 text-xs font-medium text-[var(--k-text-secondary)]">
            <Mail className="h-3.5 w-3.5 text-[var(--k-accent)]" aria-hidden="true" />
            Contact Kestrel
          </span>
          <h1 className="text-3xl font-bold tracking-tight text-[var(--k-text)] sm:text-4xl">
            Get in touch with our team.
          </h1>
          <p className="text-sm leading-relaxed text-[var(--k-text-secondary)]">
            Questions about feeds, partnerships, privacy, or terms? Send a note below.
          </p>
        </div>

        {submitted ? (
          <div className="mt-8 flex items-start gap-3 rounded-[var(--k-radius-lg)] border border-[var(--k-up)]/40 bg-[var(--k-up-soft)] p-5 text-sm text-[var(--k-text)]">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[var(--k-up)]" aria-hidden="true" />
            <div>
              <p className="font-semibold">Message received</p>
              <p className="mt-1 text-xs text-[var(--k-text-secondary)]">
                Thanks for reaching out. We&apos;ll follow up shortly.
              </p>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSubmitted(true);
            }}
            className="mt-8 space-y-4 rounded-[var(--k-radius-xl)] border border-[var(--k-border-strong)] bg-[var(--k-surface)] p-6"
          >
            <div>
              <label htmlFor="contact-email" className="block text-xs font-semibold text-[var(--k-text-secondary)]">
                Email
              </label>
              <input
                id="contact-email"
                type="email"
                required
                placeholder="you@domain.com"
                className="mt-1.5 h-10 w-full rounded-[var(--k-radius-md)] border border-[var(--k-border-strong)] bg-[var(--k-bg-alt)] px-3 text-sm text-[var(--k-text)] placeholder:text-[var(--k-text-muted)] kestrel-focus-ring"
              />
            </div>

            <div>
              <label htmlFor="contact-message" className="block text-xs font-semibold text-[var(--k-text-secondary)]">
                Message
              </label>
              <textarea
                id="contact-message"
                rows={4}
                required
                placeholder="How can we help?"
                className="mt-1.5 w-full rounded-[var(--k-radius-md)] border border-[var(--k-border-strong)] bg-[var(--k-bg-alt)] p-3 text-sm text-[var(--k-text)] placeholder:text-[var(--k-text-muted)] kestrel-focus-ring"
              />
            </div>

            <Button type="submit" variant="primary" size="md">
              Send message
            </Button>
          </form>
        )}
      </Reveal>
    </section>
  );
}
