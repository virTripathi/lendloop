"use client";
import { SignInButton, UserButton, useAuth } from "@clerk/nextjs";
import {
  ConvexReactClient,
  useConvexAuth,
  useMutation,
  usePaginatedQuery,
  useQuery,
} from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import {
  ConfirmDialog,
  Editor,
  HelpDialog,
  noticeKind,
  problem,
  type Dialog,
  type NoticeKind,
  type Tool,
} from "./editor";
import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { api } from "../convex/_generated/api";
import {
  categories,
  detectTimeZone,
  durationLabel,
  endPoint,
  today,
  utcToZonedLabel,
} from "../convex/rules";
import toolsArt from "./tools.svg";

const url = process.env.NEXT_PUBLIC_CONVEX_URL;
if (!url) throw Error("Missing NEXT_PUBLIC_CONVEX_URL");
const client = new ConvexReactClient(url);
const board = api.board;

const views = {
  browse: "Browse",
  mine: "My listings",
  outgoing: "My requests",
  incoming: "Incoming requests",
  history: "All loans",
};
type View = keyof typeof views;
type LoanFilter = "all" | "action" | "active" | "past";

function member(item: { name: string; category: string }): item is Tool {
  return "id" in item;
}

function readParams(): { view: View; category: string; availableOnly: boolean; search: string } {
  if (typeof window === "undefined")
    return { view: "browse", category: "", availableOnly: false, search: "" };
  const params = new URLSearchParams(window.location.search);
  const v = params.get("view");
  const view: View = v && v in views ? (v as View) : "browse";
  return {
    view,
    category: params.get("category") ?? "",
    availableOnly: params.get("available") === "1",
    search: params.get("q") ?? "",
  };
}

export default function Page() {
  const { userId } = useAuth();
  return (
    <ConvexProviderWithClerk client={client} useAuth={useAuth}>
      <Board key={userId ?? "guest"} />
    </ConvexProviderWithClerk>
  );
}

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M8 3v10M3 8h10"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function NoticeIcon({ kind }: { kind: NoticeKind }) {
  if (kind === "success")
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M3.5 8.5L6.5 11.5L12.5 5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 5v3.5M8 11h.01" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

const skeletonKeys = ["sk-1", "sk-2", "sk-3", "sk-4"];
function CardSkeletons({ count = 3 }: { count?: number }) {
  return (
    <div className="grid" aria-hidden="true">
      {skeletonKeys.slice(0, count).map((key) => (
        <div className="card-skeleton" key={key}>
          <div className="skel-line" />
          <div className="skel-line skel-line-lg" />
        </div>
      ))}
    </div>
  );
}

function Loading({ isGuestShell }: { isGuestShell: boolean }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 10000);
    return () => clearTimeout(timer);
  }, []);
  if (slow)
    return (
      <div role="status" className="empty empty-state">
        <span>Still connecting. Check your connection and try again.</span>
        <button type="button" onClick={() => window.location.reload()}>
          Retry
        </button>
      </div>
    );
  return (
    <div role="status" aria-label="Loading tools">
      <CardSkeletons count={isGuestShell ? 3 : 4} />
    </div>
  );
}

type Notice = { id: number; message: string; kind: NoticeKind; linkToRequests?: boolean };
type Confirmation = {
  title: string;
  message: string;
  confirmLabel: string;
  workingLabel?: string;
  danger?: boolean;
  action: () => Promise<void>;
};

function Board() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { isLoaded: clerkLoaded, isSignedIn } = useAuth();
  const admin = useQuery(board.isAdmin, isAuthenticated ? {} : "skip");
  const [day, setDay] = useState(today);
  const counts = useQuery(board.counts, isAuthenticated ? { day } : "skip");

  const [view, setView] = useState<View>("browse");
  const [category, setCategory] = useState("");
  const [availableOnly, setAvailableOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [loanFilter, setLoanFilter] = useState<LoanFilter>("all");
  const [displayTz, setDisplayTz] = useState("UTC");

  const [dialog, open] = useState<Dialog | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const nextNoticeId = useRef(1);
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  const mainRef = useRef<HTMLElement>(null);

  const remove = useMutation(board.remove);
  const trust = useMutation(board.trust);
  const decide = useMutation(board.decide);

  useEffect(() => {
    const initial = readParams();
    setView(initial.view);
    setCategory(initial.category);
    setAvailableOnly(initial.availableOnly);
    setSearch(initial.search);
    const local = detectTimeZone();
    if (local) setDisplayTz(local);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (view !== "browse") params.set("view", view);
    if (category) params.set("category", category);
    if (availableOnly) params.set("available", "1");
    if (search.trim()) params.set("q", search.trim());
    const qs = params.toString();
    window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
  }, [view, category, availableOnly, search]);

  useEffect(() => {
    const timer = setInterval(() => setDay(today()), 30000);
    const sync = () => setDay(today());
    window.addEventListener("focus", sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", sync);
    };
  }, []);

  function pushNotice(message: string, kind: NoticeKind = "success", linkToRequests = false) {
    setNotice({ id: nextNoticeId.current++, message, kind, linkToRequests });
  }

  async function runFor(key: string, action: () => Promise<unknown>, success: string) {
    setPendingIds((prev) => new Set(prev).add(key));
    try {
      await action();
      pushNotice(success, "success");
    } catch (e) {
      const msg = problem(e, "Couldn’t complete that action. Please try again.");
      pushNotice(msg, noticeKind(msg));
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  }

  const browsing = view === "browse" || view === "mine";
  const tools = usePaginatedQuery(
    board.catalog,
    browsing && (view === "browse" || isAuthenticated)
      ? { mine: view === "mine", category, day }
      : "skip",
    { initialNumItems: 20 },
  );
  const loans = usePaginatedQuery(
    board.requests,
    !browsing && isAuthenticated && (view !== "history" || admin) ? { view, day } : "skip",
    { initialNumItems: 20 },
  );
  const list = browsing ? tools : loans;

  const visibleTools = useMemo(() => {
    const term = search.trim().toLowerCase();
    return tools.results.filter((item) => {
      if (availableOnly && member(item) && item.taken) return false;
      if (!term) return true;
      return (
        item.name.toLowerCase().includes(term) ||
        item.category.toLowerCase().includes(term) ||
        (member(item) && item.description.toLowerCase().includes(term))
      );
    });
  }, [tools.results, availableOnly, search]);

  const visibleLoans = useMemo(() => {
    return loans.results.filter((l) => {
      if (loanFilter === "all") return true;
      if (loanFilter === "action") return l.canDecide || l.overdue;
      if (loanFilter === "active") return l.status === "approved";
      return l.status === "returned" || l.status === "declined" || l.status === "closed" || l.status === "expired";
    });
  }, [loans.results, loanFilter]);

  const showGuestShell = !isAuthenticated && (!clerkLoaded || !isSignedIn);
  const authMismatch = !isAuthenticated && !isLoading && Boolean(isSignedIn);
  const heroArtSrc = typeof toolsArt === "string" ? toolsArt : toolsArt.src;
  const headingText =
    view === "browse" ? (isAuthenticated ? "All tools" : "Available tools") : views[view];

  return (
    <>
      <a href="#main" className="skip">
        Skip to content
      </a>
      <header className="site-header">
        <button
          type="button"
          className="brand-btn"
          onClick={() => {
            setView("browse");
            setLoanFilter("all");
          }}
        >
          <svg width="34" height="30" viewBox="0 0 36 32" aria-hidden="true">
            <path
              d="M18 16C4 -8 -5 34 14 21M18 16C32 40 41 -2 22 11"
              stroke="currentColor"
              strokeWidth="5"
              fill="none"
              strokeLinecap="round"
            />
          </svg>
          LendLoop
        </button>
        {isAuthenticated ? (
          <div className="actions">
            <button type="button" onClick={() => open("new")}>
              <PlusIcon /> List a tool
            </button>
            <UserButton />
          </div>
        ) : authMismatch ? (
          <UserButton />
        ) : showGuestShell ? (
          <SignInButton mode="modal">
            <button type="button">Sign in to lend or borrow</button>
          </SignInButton>
        ) : (
          <div className="btn-skeleton" aria-hidden="true" />
        )}
      </header>
      <main id="main" ref={mainRef} tabIndex={-1}>
        {authMismatch && (
          <div role="alert" className="notice notice-error">
            <span className="notice-content">
              <NoticeIcon kind="error" />
              You’re signed in, but we couldn’t reconnect to the tool board. Try reloading the page.
            </span>
            <button type="button" className="quiet" onClick={() => window.location.reload()}>
              Retry
            </button>
          </div>
        )}
        {showGuestShell && (
          <section className="hero">
            <div className="hero-copy">
              <h1>Share tools with your neighbors.</h1>
              <p className="hero-sub">
                Browse what’s available nearby, request dates without the back-and-forth, and keep
                returns on track together.
              </p>
              <SignInButton mode="modal">
                <button type="button">Sign in to lend or borrow</button>
              </SignInButton>
            </div>
            <Image
              src={heroArtSrc}
              alt=""
              width={350}
              height={255}
              className="art"
              priority
              fetchPriority="high"
              unoptimized
            />
          </section>
        )}
        {isAuthenticated && (
          <nav aria-label="Views">
            {(Object.keys(views) as View[]).map((key) => {
              if (key === "history" && !admin) return null;
              const badgeCount =
                key === "incoming"
                  ? (counts?.incomingPending ?? 0) + (counts?.incomingOverdue ?? 0)
                  : key === "outgoing"
                    ? (counts?.outgoingOverdue ?? 0)
                    : 0;
              const hasLate =
                (key === "incoming" && (counts?.incomingOverdue ?? 0) > 0) ||
                (key === "outgoing" && (counts?.outgoingOverdue ?? 0) > 0);
              return (
                <button
                  type="button"
                  key={key}
                  aria-current={view === key ? "page" : undefined}
                  onClick={() => {
                    setView(key);
                    setLoanFilter("all");
                    if (key !== "browse") setAvailableOnly(false);
                  }}
                >
                  <span>{views[key]}</span>
                  {badgeCount > 0 && (
                    <span className={`nav-badge ${hasLate ? "nav-badge-late" : ""}`}>
                      {counts?.capped ? `${badgeCount}+` : badgeCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        )}
        <section className="title">
          {isAuthenticated ? <h1>{headingText}</h1> : <h2>{headingText}</h2>}
          {view === "browse" && (
            <select
              id="category-filter"
              name="category"
              aria-label="Filter by category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
        </section>

        {isAuthenticated && view === "browse" && (
          <div className="toolbar">
            <input
              type="search"
              id="tool-search"
              name="q"
              className="search-input"
              placeholder="Search tools…"
              aria-label="Search tools"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button
              type="button"
              className="chip"
              aria-pressed={availableOnly}
              onClick={() => setAvailableOnly((prev) => !prev)}
            >
              Available now
            </button>
          </div>
        )}

        {isAuthenticated && !browsing && (
          <fieldset className="toolbar fieldset-bare" aria-label="Filter requests by status">
            {(
              [
                ["all", "All"],
                ["action", "Needs action"],
                ["active", "Active"],
                ["past", "Past"],
              ] as const
            ).map(([key, label]) => (
              <button
                type="button"
                key={key}
                className="chip"
                aria-pressed={loanFilter === key}
                onClick={() => setLoanFilter(key)}
              >
                {label}
              </button>
            ))}
          </fieldset>
        )}

        {(isLoading && !showGuestShell) || list.status === "LoadingFirstPage" ? (
          <Loading isGuestShell={showGuestShell} />
        ) : (
          <>
            {browsing ? (
              visibleTools.length === 0 ? (
                <div className="empty empty-state">
                  <p>
                    {list.status === "CanLoadMore" && tools.results.length === 0
                      ? "No available tools on this page."
                      : view === "mine"
                        ? "You haven’t listed any tools yet."
                        : search.trim() || availableOnly
                          ? "No tools on this page match those filters."
                          : category
                            ? "No tools in this category yet."
                            : isAuthenticated
                              ? "No tools listed yet. Share the first one with your neighbors."
                              : "No tools available right now. Check back soon."}
                  </p>
                  <div className="actions">
                    {(category || availableOnly || search.trim()) && view === "browse" && (
                      <button
                        type="button"
                        className="quiet"
                        onClick={() => {
                          setCategory("");
                          setAvailableOnly(false);
                          setSearch("");
                        }}
                      >
                        Reset filters
                      </button>
                    )}
                    {isAuthenticated && (view === "mine" || (!category && !search.trim())) && (
                      <button type="button" onClick={() => open("new")}>
                        <PlusIcon /> List a tool
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid">
                  {visibleTools.map((item, i) => {
                    const isMember = member(item);
                    const busy = isMember && pendingIds.has(item.id);
                    const CardHeading = isAuthenticated ? "h2" : "h3";
                    return (
                      <article key={isMember ? item.id : `${item.category}-${item.name}-${i}`}>
                        <div className="card-top">
                          <small>{item.category}</small>
                          {isMember && item.mine && view === "browse" && (
                            <span className="pill">Your listing</span>
                          )}
                        </div>
                        <CardHeading>{item.name}</CardHeading>
                        {isMember ? (
                          <>
                            <div className="meta">
                              {item.condition}
                              {item.trusted && (
                                <span
                                  className="trust-tag"
                                  title="Verified by a LendLoop admin"
                                >
                                  {" · "}
                                  <span aria-hidden="true">✓</span> Trusted Lender
                                </span>
                              )}
                            </div>
                            <p>{item.description}</p>
                            <div className="actions">
                              <b
                                className={
                                  item.reserved
                                    ? "status-reserved"
                                    : item.taken
                                      ? "status-onloan"
                                      : "status-available"
                                }
                              >
                                {item.reserved
                                  ? item.busyStart
                                    ? `Reserved from ${utcToZonedLabel(item.busyStart, displayTz)}`
                                    : "Reserved later today"
                                  : item.taken
                                    ? item.busyEnd
                                      ? `On loan until ${utcToZonedLabel(item.busyEnd, displayTz)}`
                                      : "On loan"
                                    : "Available now"}
                              </b>
                              <button
                                type="button"
                                className="quiet"
                                aria-label={
                                  item.mine ? `Edit ${item.name}` : `Request dates for ${item.name}`
                                }
                                onClick={() => open(item)}
                              >
                                {item.mine ? "Edit" : "Request dates"}
                              </button>
                            </div>
                            {(item.mine || admin) && (
                              <div className="actions">
                                {admin && (
                                  <button
                                    type="button"
                                    className={`link ${item.trusted ? "link-danger" : ""}`}
                                    disabled={busy}
                                    aria-label={
                                      item.trusted
                                        ? `Remove trust from lender of ${item.name}`
                                        : `Mark lender of ${item.name} trusted`
                                    }
                                    onClick={() => {
                                      const count = item.lenderListingCount;
                                      const countLabel =
                                        count === undefined
                                          ? "all active listings"
                                          : count > 50
                                            ? "50+ active listings"
                                            : `${count} active ${count === 1 ? "listing" : "listings"}`;
                                      setConfirmation({
                                        title: item.trusted
                                          ? "Remove trust badge?"
                                          : "Mark lender as trusted?",
                                        message: `This updates Neighbor #${item.lenderRef ?? "------"} across ${countLabel}. Trusted status is a visual badge and grants no extra permissions.`,
                                        confirmLabel: item.trusted ? "Remove trust" : "Mark trusted",
                                        workingLabel: "Updating…",
                                        danger: item.trusted,
                                        action: async () => {
                                          await trust({ id: item.id, trusted: !item.trusted });
                                          pushNotice("Lender updated.", "success");
                                        },
                                      });
                                    }}
                                  >
                                    {item.trusted ? "Remove trust" : "Mark trusted"}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="link link-danger"
                                  disabled={busy}
                                  aria-label={`Remove ${item.name}`}
                                  onClick={() =>
                                    setConfirmation({
                                      title: `Remove ${item.name}?`,
                                      message:
                                        "Pending requests will close and borrowers will be notified. Approved loans stay active until returned.",
                                      confirmLabel: "Remove listing",
                                      workingLabel: "Removing…",
                                      danger: true,
                                      action: async () => {
                                        await remove({ id: item.id });
                                        pushNotice("Listing removed.", "success");
                                        mainRef.current?.focus();
                                      },
                                    })
                                  }
                                >
                                  {busy ? "Removing…" : "Remove"}
                                </button>
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="guest-hint">Sign in for details & dates</span>
                        )}
                      </article>
                    );
                  })}
                </div>
              )
            ) : visibleLoans.length === 0 ? (
              <div className="empty empty-state">
                <p>
                  {loanFilter !== "all"
                    ? "No requests match this status filter."
                    : view === "outgoing"
                      ? "You haven’t requested any tools yet."
                      : view === "incoming"
                        ? "No incoming borrow requests yet."
                        : "No approved or returned loans yet."}
                </p>
                {loanFilter !== "all" ? (
                  <button type="button" className="quiet" onClick={() => setLoanFilter("all")}>
                    Show all
                  </button>
                ) : (
                  view === "outgoing" && (
                    <button type="button" onClick={() => setView("browse")}>
                      Browse tools
                    </button>
                  )
                )}
              </div>
            ) : (
              visibleLoans.map((l) => {
                const displayName = l.name || "Tool listing";
                const busy = pendingIds.has(l.id);
                const statusText = l.overdue
                  ? "Overdue"
                  : l.status === "closed"
                    ? l.closeReason === "removed"
                      ? "Closed · listing removed"
                      : "Closed · listing edited"
                    : l.status;
                const duration = durationLabel(l.start, l.end);
                return (
                  <article className="loan" key={l.id}>
                    <div className="loan-main">
                      <div className="actions" style={{ justifyContent: "flex-start", gap: 8 }}>
                        <small className={l.overdue ? "late" : ""}>{statusText}</small>
                        {l.competing && (
                          <span className="pill pill-warn">Overlapping pending request</span>
                        )}
                      </div>
                      <h2>{displayName}</h2>
                      <div className="loan-ref">
                        {view !== "outgoing" ? `Neighbor #${l.borrowerRef}` : `Ref #${l.id.slice(0, 6)}`}
                      </div>
                      <div className="loan-when">
                        <time dateTime={l.start}>{utcToZonedLabel(l.start, displayTz)}</time>
                        {" → "}
                        <time dateTime={endPoint(l.start, l.end)}>
                          {utcToZonedLabel(endPoint(l.start, l.end), displayTz)}
                        </time>
                        {duration ? ` (${duration})` : ""}
                      </div>
                      {l.activity && <p>{l.activity}</p>}
                      {l.canReturn && (
                        <p className="field-hint">Either neighbor can mark this loan returned.</p>
                      )}
                      {l.reminder && (
                        <b className="late">
                          Reminder posted {l.reminder} · Please return this tool to its lender.
                        </b>
                      )}
                      {l.overdue && !l.reminder && view === "incoming" && (
                        <p className="field-hint">
                          Past due · Daily reminders run automatically until returned.
                        </p>
                      )}
                    </div>
                    <div className="loan-actions">
                      {l.canDecide && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`Approve ${displayName} request ${l.id.slice(0, 6)}`}
                            onClick={() =>
                              runFor(l.id, () => decide({ id: l.id, status: "approved" }), "Request approved.")
                            }
                          >
                            {busy ? "Approving…" : "Approve"}
                          </button>
                          <button
                            type="button"
                            className="link link-danger"
                            disabled={busy}
                            aria-label={`Decline ${displayName} request ${l.id.slice(0, 6)}`}
                            onClick={() =>
                              setConfirmation({
                                title: `Decline request for ${displayName}?`,
                                message: `Neighbor #${l.borrowerRef} will be notified that this request was declined.`,
                                confirmLabel: "Decline request",
                                workingLabel: "Declining…",
                                danger: true,
                                action: async () => {
                                  await decide({ id: l.id, status: "declined" });
                                  pushNotice("Request declined.", "success");
                                  mainRef.current?.focus();
                                },
                              })
                            }
                          >
                            Decline
                          </button>
                        </>
                      )}
                      {l.canReturn && (
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Mark returned ${displayName} request ${l.id.slice(0, 6)}`}
                          onClick={() =>
                            setConfirmation({
                              title: `Mark ${displayName} returned?`,
                              message:
                                "This ends the loan immediately and makes the tool available again. Both neighbors are notified.",
                              confirmLabel: "Mark returned",
                              workingLabel: "Recording…",
                              action: async () => {
                                await decide({ id: l.id, status: "returned" });
                                pushNotice("Return recorded.", "success");
                                mainRef.current?.focus();
                              },
                            })
                          }
                        >
                          {busy ? "Recording…" : "Mark returned"}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )}
            {(list.status === "CanLoadMore" || list.status === "LoadingMore") && (
              <button
                type="button"
                className="quiet"
                disabled={list.status === "LoadingMore"}
                onClick={() => list.loadMore(20)}
              >
                {list.status === "LoadingMore" ? "Loading more…" : "Load more"}
              </button>
            )}
          </>
        )}
        {dialog && isAuthenticated && (
          <Editor item={dialog} day={day} close={() => open(null)} done={pushNotice} />
        )}
        {confirmation && (
          <ConfirmDialog
            title={confirmation.title}
            message={confirmation.message}
            confirmLabel={confirmation.confirmLabel}
            workingLabel={confirmation.workingLabel}
            danger={confirmation.danger}
            onConfirm={confirmation.action}
            onClose={() => setConfirmation(null)}
          />
        )}
        {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} />}
      </main>
      <footer className="site-footer">
        <span>LendLoop · Neighborhood tool library</span>
        <button type="button" className="link" onClick={() => setHelpOpen(true)}>
          How it works
        </button>
      </footer>
      {notice && (
        <div
          key={notice.id}
          role={notice.kind === "success" ? "status" : "alert"}
          className={`notice notice-banner notice-${notice.kind}`}
        >
          <span className="notice-content">
            <NoticeIcon kind={notice.kind} />
            <span>{notice.message}</span>
            {notice.linkToRequests && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  setView("outgoing");
                  setLoanFilter("all");
                }}
              >
                View My requests
              </button>
            )}
          </span>
          <button
            type="button"
            className="notice-close"
            aria-label="Dismiss message"
            onClick={() => setNotice(null)}
          >
            ×
          </button>
        </div>
      )}
    </>
  );
}
