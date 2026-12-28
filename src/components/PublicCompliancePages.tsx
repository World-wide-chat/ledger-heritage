import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  FileCheck2,
  Lock,
  Mail,
  Scale,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { FamilySearchConnectCard } from './FamilySearchConnectCard';
import type { FamilyTree } from '../types';

export type PublicDocPage = 'privacy' | 'terms' | 'security' | 'compatibility' | 'support';

interface PublicCompliancePagesProps {
  page: PublicDocPage;
  onNavigatePage: (page: PublicDocPage) => void;
  onBackHome: () => void;
  firebaseUser?: { uid: string; displayName: string } | null;
  activeTree?: FamilyTree | null;
  canEditActiveTree?: boolean;
  onImportedTree?: (treeId: string) => void;
}

const CONTACT_EMAIL = 'donaldridley41@gmail.com';
const EFFECTIVE_DATE = 'December 27, 2026';

const DOC_TABS: Array<{ id: PublicDocPage; label: string }> = [
  { id: 'compatibility', label: 'FamilySearch Readiness' },
  { id: 'privacy', label: 'Privacy Policy' },
  { id: 'terms', label: 'Terms of Service' },
  { id: 'security', label: 'Security & OAuth' },
  { id: 'support', label: 'Support & Contact' },
];

export const PublicCompliancePages: React.FC<PublicCompliancePagesProps> = ({
  page,
  onNavigatePage,
  onBackHome,
  firebaseUser,
  activeTree,
  canEditActiveTree,
  onImportedTree,
}) => {
  const [copiedUri, setCopiedUri] = useState<string | null>(null);
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactTopic, setContactTopic] = useState('FamilySearch Partner Review');
  const [contactMessage, setContactMessage] = useState('');
  const [contactError, setContactError] = useState<string | null>(null);
  const [contactSubmitted, setContactSubmitted] = useState(false);

  const origin = useMemo(() => {
    if (typeof window === 'undefined') return 'https://your-domain.example';
    return window.location.origin;
  }, []);

  const callbackUri = `${origin}/auth/familysearch/callback`;

  const handleCopy = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedUri(key);
      window.setTimeout(() => setCopiedUri(null), 1800);
    } catch {
      setCopiedUri(null);
    }
  };

  const handleContactSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = contactEmail.trim();
    if (!contactName.trim() || !trimmedEmail || !contactMessage.trim()) {
      setContactError('Please complete your name, email address, and message.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setContactError('Please enter a valid email address.');
      return;
    }
    setContactError(null);
    setContactSubmitted(true);
  };

  const mailtoHref = useMemo(() => {
    const subject = encodeURIComponent(`[Heritage Ledger] ${contactTopic} — ${contactName || 'Inquiry'}`);
    const body = encodeURIComponent(
      `${contactMessage}\n\nFrom: ${contactName}\nReply-to: ${contactEmail}`
    );
    return `mailto:${CONTACT_EMAIL}?subject=${subject}&body=${body}`;
  }, [contactEmail, contactMessage, contactName, contactTopic]);

  return (
    <div className="space-y-8 pb-10">
      {/* Top Breadcrumb & Sub-Navigation */}
      <div className="space-y-5 border-b border-zinc-200 dark:border-zinc-800 pb-6">
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Heritage Ledger Home
        </button>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Governance &amp; Partner Documentation · Effective {EFFECTIVE_DATE}
            </p>
            <h1 className="text-3xl lg:text-4xl font-serif font-medium tracking-tight text-zinc-900 dark:text-zinc-50">
              {page === 'privacy' && 'Privacy Policy'}
              {page === 'terms' && 'Terms of Service'}
              {page === 'security' && 'Security & OAuth Architecture'}
              {page === 'compatibility' && 'FamilySearch Compatibility & API Readiness'}
              {page === 'support' && 'Support & Partner Inquiries'}
            </h1>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 overflow-x-auto max-w-full">
            {DOC_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => onNavigatePage(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  page === tab.id
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* COMPATIBILITY & API READINESS */}
      {page === 'compatibility' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-8 space-y-10 max-w-3xl">
            <section className="space-y-3">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Status: Designed for FamilySearch Compatibility Review
              </p>
              <h2 className="text-2xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                How Heritage Ledger Complements the Shared Family Tree
              </h2>
              <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
                Heritage Ledger is a public web application open for anyone to sign up—designed to complement, not replace, the global shared family tree. It serves as a source-first family chronicle studio where members create dedicated trees and organize oral histories, heirloom photographs, recipes, military rolls, estate transcripts, and print-ready PDF keepsakes with strong living-person privacy controls and standards-based GEDCOM portability.
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Note: Heritage Ledger is not yet certified by FamilySearch and does not display the official FamilySearch Compatible logo. Certification marks are reserved strictly for approved Solutions Gallery applications.
              </p>
            </section>

            <section className="space-y-4 pt-8 border-t border-zinc-200 dark:border-zinc-800">
              <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Phased Integration Architecture
              </h2>
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                <div className="py-4 space-y-1">
                  <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    Phase 01 · Read Compatibility First
                  </p>
                  <h3 className="text-base font-medium text-zinc-900 dark:text-zinc-100">
                    Authenticated Read &amp; Source Verification
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    Follows FamilySearch’s required sequence: establish verified Read Compatibility (ancestry lookup, vital dates, source references, and living-person flags) via user-initiated OAuth 2.0 before requesting any Write scopes.
                  </p>
                </div>
                <div className="py-4 space-y-1">
                  <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    Phase 02 · Source-Centric Write Compatibility
                  </p>
                  <h3 className="text-base font-medium text-zinc-900 dark:text-zinc-100">
                    Reason Statements &amp; Explicit User Confirmation
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    Any future write action (attaching citations, memories, or vital facts) requires explicit per-record user confirmation with attached source evidence—no bulk scraping, automated mass-merges, or unverified overwrites.
                  </p>
                </div>
                <div className="py-4 space-y-1">
                  <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    Phase 03 · Strict Resource Stewardship
                  </p>
                  <h3 className="text-base font-medium text-zinc-900 dark:text-zinc-100">
                    Respectful API Quotas &amp; Zero Unofficial Scraping
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    Until an approved API key is issued, Heritage Ledger’s automated archive search explicitly excludes FamilySearch domains and queries only open public APIs (Library of Congress, Chronicling America, Internet Archive, Open Library, Wikidata, and Wikipedia).
                  </p>
                </div>
              </div>
            </section>

            <section className="space-y-4 pt-8 border-t border-zinc-200 dark:border-zinc-800">
              <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Beta OAuth 2.0 Connection &amp; Callback URI
              </h2>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Heritage Ledger connects directly to FamilySearch&apos;s Beta OAuth 2.0 endpoint (<code className="font-mono text-xs">https://identbeta.familysearch.org/cis-web/oauth2/v3/authorization</code>) with PKCE (<code className="font-mono text-xs">S256</code>) and environment-separated callback URIs. Callback URIs must match verbatim and gracefully handle <code className="font-mono text-xs">error=access_denied</code> cancellations.
              </p>

              <FamilySearchConnectCard
                firebaseUser={firebaseUser}
                activeTree={activeTree}
                canEditActiveTree={canEditActiveTree}
                onImportedTree={onImportedTree ? (treeId) => onImportedTree(treeId) : undefined}
              />

              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Registered Redirect URI
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy(callbackUri, 'prod')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 cursor-pointer"
                  >
                    {copiedUri === 'prod' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy URI
                      </>
                    )}
                  </button>
                </div>
                <p className="font-mono text-xs break-all text-zinc-900 dark:text-zinc-100 bg-zinc-50 dark:bg-zinc-900 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800">
                  {callbackUri}
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Direct policy links for your Developer Center submission:{' '}
                  <span className="font-mono">{origin}/#/privacy</span> ·{' '}
                  <span className="font-mono">{origin}/#/terms</span> ·{' '}
                  <span className="font-mono">{origin}/#/security</span>
                </p>
              </div>
            </section>
          </div>

          {/* Right Rail: Review Readiness Checklist */}
          <aside className="lg:col-span-4 space-y-6">
            <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-4">
              <div className="flex items-center gap-2 text-zinc-900 dark:text-zinc-100">
                <FileCheck2 className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                <h2 className="text-base font-serif font-medium">Review Readiness Checklist</h2>
              </div>

              <div className="space-y-3 text-xs">
                <p className="font-medium text-zinc-900 dark:text-zinc-100">Implemented on This Site</p>
                <ul className="space-y-2 text-zinc-600 dark:text-zinc-400">
                  {[
                    'Public landing page accessible before sign-in',
                    'Published Privacy Policy & Terms of Service',
                    'Dedicated Security & OAuth 2.0 Architecture page',
                    'Working Support & Partner Contact channel',
                    'Non-scraping policy excluding FamilySearch until authorized',
                    'Role-based access (Owner, Editor, Viewer) & HTTPS transport',
                    'GEDCOM 5.5.1 import/export & archival PDF reports',
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 space-y-2 text-xs">
                <p className="font-medium text-zinc-900 dark:text-zinc-100">
                  Remaining Steps in Developer Center
                </p>
                <ul className="space-y-1.5 text-zinc-600 dark:text-zinc-400 list-disc pl-4">
                  <li>Register a legal business or non-profit entity (required for Solutions Gallery listing)</li>
                  <li>Attach a custom production HTTPS domain (replacing preview URL)</li>
                  <li>Sign the Compatible Product Affiliate Agreement &amp; Security Assessment</li>
                  <li>Complete sandbox Read Compatibility testing before applying for production keys</li>
                </ul>
              </div>

              <button
                type="button"
                onClick={() => onNavigatePage('support')}
                className="w-full py-2 px-4 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 transition-colors cursor-pointer"
              >
                Contact Support &amp; Partnerships
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* PRIVACY POLICY */}
      {page === 'privacy' && (
        <article className="max-w-3xl space-y-8 text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
          <section className="space-y-2">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              1. Independent Data Controller Statement
            </h2>
            <p>
              Heritage Ledger is a publicly accessible web application open to anyone to sign up and operates as an independent data controller for all information created, uploaded, or managed inside Heritage Ledger. If you later connect an authorized third-party genealogy service (such as FamilySearch), data retrieved from that service is handled strictly in accordance with this Privacy Policy and that service’s data transfer terms.
            </p>
          </section>

          <section className="space-y-2 pt-6 border-t border-zinc-200 dark:border-zinc-800">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              2. Information We Collect
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Account Identity:</strong> Your display name, email address, and profile identifier provided via delegated OAuth sign-in (we never collect or store plaintext passwords).
              </li>
              <li>
                <strong>Family History Content:</strong> Family trees, relative profiles, marriages, source citations, uploaded photographs, oral history recordings, recipes, heirlooms, and research notes you intentionally submit.
              </li>
              <li>
                <strong>Optional DNA Match Profiles:</strong> If you choose to create a discoverable genetic profile, only summary ethnicity breakdowns, kit labels, and haplogroups are shared with matched collaborators—raw DNA files are never published publicly.
              </li>
              <li>
                <strong>Collaboration Records:</strong> Tree membership roles (Owner, Editor, Viewer), invite codes, comments, and tree activity history visible only to invited collaborators.
              </li>
            </ul>
          </section>

          <section className="space-y-2 pt-6 border-t border-zinc-200 dark:border-zinc-800">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              3. Public Signup, Account Controls &amp; Living-Person Safeguards
            </h2>
            <p>
              Heritage Ledger is open to the public—anyone can create an account and start building family trees, researching open historical archives, and inviting relatives to collaborate. Within this public platform, each tree owner controls who can view or edit their specific tree (Owner, Editor, or Viewer roles), and profiles marked as living are restricted to authorized tree members and excluded from public archive search submissions to protect living relatives’ personal privacy.
            </p>
          </section>

          <section className="space-y-2 pt-6 border-t border-zinc-200 dark:border-zinc-800">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              4. No Selling of Personal or Family Data
            </h2>
            <p>
              Heritage Ledger does not sell, rent, trade, or broker your personal information, family trees, or genetic metadata to advertisers, insurers, employers, or third-party data brokers. We do not display behavioral ads.
            </p>
          </section>

          <section className="space-y-2 pt-6 border-t border-zinc-200 dark:border-zinc-800">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              5. Your Data Rights, Portability &amp; Deletion (GDPR / CCPA)
            </h2>
            <p>
              You retain full ownership of your family history data. At any time, you may export your complete tree in standard GEDCOM 5.5.1 format or printable PDF reports, revoke collaborator invites, delete individual records or hints, or permanently delete your family tree. To request a complete account erasure or privacy review, email{' '}
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="text-emerald-800 dark:text-emerald-400 hover:underline font-medium"
              >
                {CONTACT_EMAIL}
              </a>
              .
            </p>
          </section>
        </article>
      )}

      {/* TERMS OF SERVICE */}
      {page === 'terms' && (
        <article className="max-w-3xl space-y-8 text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
          <section className="space-y-2">
            <div className="flex items-center gap-2 text-zinc-900 dark:text-zinc-100">
              <Scale className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              <h2 className="text-xl font-serif font-medium">1. Acceptance &amp; Purpose</h2>
            </div>
            <p>
              By accessing or using Heritage Ledger, you agree to these Terms of Service and our Privacy Policy. Heritage Ledger is a public web application open to anyone to sign up, providing collaborative tools for documenting family history, historical citations, photographs, oral histories, and genetic match communication.
            </p>
          </section>

          <section className="space-y-2 pt-6 border-t border-zinc-200 dark:border-zinc-800">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              2. Ownership &amp; Stewardship of Family Content
            </h2>
            <p>
              You retain ownership of all original stories, photos, transcriptions, and research records you contribute. By inviting collaborators to a tree, you grant those invited members permission to view (and, if assigned Editor access, edit) the tree in accordance with the roles you configure.
            </p>
          </section>

          <section className="space-y-2 pt-6 border-t border-zinc-200 dark:border-zinc-800">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              3. Source Attribution &amp; Respect for Third-Party Archives
            </h2>
            <p>
              Users agree not to use Heritage Ledger to scrape, bulk-harvest, or unlawfully redistribute copyrighted content or restricted genealogical databases. When integrating public archives (including Library of Congress, Chronicling America, Internet Archive, Open Library, Wikidata, and Wikipedia) or future authorized partner APIs, original source citations and repository links must be preserved.
            </p>
          </section>

          <section className="space-y-2 pt-6 border-t border-zinc-200 dark:border-zinc-800">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              4. Prohibited Conduct &amp; Living-Person Consent
            </h2>
            <p>
              You agree not to publish private contact details, financial records, or sensitive medical information of living individuals without their consent, nor attempt to bypass access controls, rate limits, or authentication safeguards.
            </p>
          </section>

          <section className="space-y-2 pt-6 border-t border-zinc-200 dark:border-zinc-800">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              5. Questions &amp; Legal Notices
            </h2>
            <p>
              Direct legal, copyright, or Terms of Service inquiries to{' '}
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="text-emerald-800 dark:text-emerald-400 hover:underline font-medium"
              >
                {CONTACT_EMAIL}
              </a>
              .
            </p>
          </section>
        </article>
      )}

      {/* SECURITY & OAUTH */}
      {page === 'security' && (
        <div className="max-w-3xl space-y-8 text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-2">
              <Lock className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              <h2 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Zero Plaintext Passwords
              </h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Users authenticate strictly through hosted OAuth 2.0 identity providers. Heritage Ledger never requests, intercepts, logs, or stores user passwords.
              </p>
            </div>
            <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-2">
              <ShieldCheck className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              <h2 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                TLS / HTTPS Encryption
              </h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                All browser sessions, API calls, and database connections run exclusively over encrypted HTTPS/TLS channels with strict security boundaries.
              </p>
            </div>
          </div>

          <section className="space-y-2 pt-6 border-t border-zinc-200 dark:border-zinc-800">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              OAuth 2.0 Authorization Code &amp; Token Discipline
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Separate callback URIs and credentials per environment (Integration/Sandbox, Beta, Production).</li>
              <li>Server-side secret storage for API keys—private keys are never shipped in browser bundles.</li>
              <li>No permanent persistence of raw external API session identifiers.</li>
              <li>Graceful handling of revoked tokens and user-cancelled authorization flows (<code className="font-mono text-xs">error=access_denied</code>).</li>
            </ul>
          </section>

          <section className="space-y-2 pt-6 border-t border-zinc-200 dark:border-zinc-800">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Database Isolation &amp; Role-Based Access Control
            </h2>
            <p>
              Every family tree is strictly partitioned by document path and enforced by server-side Cloud Firestore Security Rules:
            </p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li><strong>Default Deny:</strong> All reads and writes are rejected unless explicitly authorized.</li>
              <li><strong>Tree Ownership &amp; Roles:</strong> Only verified tree owners can delete trees or alter collaborator permissions; Editors can manage records; Viewers receive strictly read-only access.</li>
              <li><strong>Schema &amp; Bounds Validation:</strong> Field allowlists, string length limits, and timestamp integrity are validated server-side on every write.</li>
              <li><strong>URL Safety:</strong> External source links are sanitized to <code className="font-mono text-xs">http/https</code> protocols and opened with <code className="font-mono text-xs">rel=&quot;noopener noreferrer&quot;</code>.</li>
            </ul>
          </section>

          <section className="space-y-2 pt-6 border-t border-zinc-200 dark:border-zinc-800">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Responsible Security Disclosure
            </h2>
            <p>
              If you discover a potential security vulnerability, please email{' '}
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="text-emerald-800 dark:text-emerald-400 hover:underline font-medium"
              >
                {CONTACT_EMAIL}
              </a>{' '}
              with steps to reproduce so we can investigate and respond promptly.
            </p>
          </section>
        </div>
      )}

      {/* SUPPORT & CONTACT */}
      {page === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 max-w-5xl">
          <div className="lg:col-span-5 space-y-5">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Direct Contact &amp; Partner Review Desk
            </h2>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Reach out for user support, data export or deletion requests, security disclosures, or FamilySearch compatibility review inquiries.
            </p>
            <div className="space-y-2 text-sm text-zinc-700 dark:text-zinc-300 pt-2">
              <div className="flex items-center gap-2.5">
                <Mail className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
                <a
                  href={`mailto:${CONTACT_EMAIL}`}
                  className="hover:underline font-medium break-all"
                >
                  {CONTACT_EMAIL}
                </a>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Typical response time: 2 business days for support and privacy inquiries.
              </p>
            </div>
          </div>

          <div className="lg:col-span-7">
            {contactSubmitted ? (
              <div className="p-6 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-4">
                <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-300 font-medium">
                  <CheckCircle2 className="w-5 h-5" />
                  Inquiry Prepared
                </div>
                <p className="text-sm text-zinc-700 dark:text-zinc-300">
                  Thank you, {contactName}. To ensure direct delivery to our support desk, send the prepared message below using your email client.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <a
                    href={mailtoHref}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Send via Email Client
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setContactSubmitted(false);
                      setContactMessage('');
                    }}
                    className="text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:underline cursor-pointer"
                  >
                    Compose Another Message
                  </button>
                </div>
              </div>
            ) : (
              <form
                onSubmit={handleContactSubmit}
                className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-4"
              >
                {contactError && (
                  <p className="p-3 text-xs rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
                    {contactError}
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 block">
                    Your Name
                    <input
                      type="text"
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="Full name"
                      className="w-full px-3.5 py-2 text-sm font-normal rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>
                  <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 block">
                    Email Address
                    <input
                      type="email"
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      placeholder="name@organization.org"
                      className="w-full px-3.5 py-2 text-sm font-normal rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>
                </div>

                <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 block">
                  Topic
                  <select
                    value={contactTopic}
                    onChange={(e) => setContactTopic(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm font-normal rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  >
                    <option value="FamilySearch Partner Review">FamilySearch Partner Review</option>
                    <option value="Privacy & Data Deletion Request">Privacy &amp; Data Deletion Request</option>
                    <option value="Security Disclosure">Security Disclosure</option>
                    <option value="General Support">General Support</option>
                  </select>
                </label>

                <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 block">
                  Message
                  <textarea
                    rows={4}
                    value={contactMessage}
                    onChange={(e) => setContactMessage(e.target.value)}
                    placeholder="Share details about your question, review request, or data inquiry..."
                    className="w-full px-3.5 py-2 text-sm font-normal rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 resize-y"
                  />
                </label>

                <button
                  type="submit"
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 transition-colors cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Prepare Message
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
