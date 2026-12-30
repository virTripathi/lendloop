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
  noticeKind,
  problem,
  type Dialog,
  type NoticeKind,
  type Tool,
} from "./editor";
import { useEffect, useState } from "react";
import { api } from "../convex/_generated/api";

import { categories, intervalLabel, today } from "../convex/rules";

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
function member(item: { name: string; category: string }): item is Tool {
  return "id" in item;
}
export default function Page() {
  const { userId } = useAuth();
  return (
    <ConvexProviderWithClerk client={client} useAuth={useAuth}>
      <Board key={userId ?? "guest"} />
    </ConvexProviderWithClerk>
  );
}

function Loading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 10000);
    return () => clearTimeout(timer);
  }, []);
  return slow ? (
    <div role="status">
      Still connecting. Check your connection.{" "}
      <button type="button" onClick={() => window.location.reload()}>
        Retry
      </button>
    </div>
  ) : (
    <p role="status">Loading…</p>
  );
}
type Notice = { message: string; kind: NoticeKind };
type Confirmation = { title: string; message: string; confirmLabel: string; action: () => void };
function Board() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { isSignedIn } = useAuth();

  const admin = useQuery(board.isAdmin, isAuthenticated ? {} : "skip");
  const [view, setView] = useState<View>("browse");
  const [category, filter] = useState("");
  const [dialog, open] = useState<Dialog | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [day, setDay] = useState(today);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pending, setPending] = useState(false);
  const remove = useMutation(board.remove),
    trust = useMutation(board.trust),
    decide = useMutation(board.decide);
  function pushNotice(message: string, kind: NoticeKind = "success") {
    setNotice({ message, kind });
  }
  useEffect(() => {
    const timer = setInterval(() => setDay(today()), 30000);
    const sync = () => setDay(today());
    window.addEventListener("focus", sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", sync);
    };
  }, []);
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
  async function run(action: () => Promise<unknown>, success: string) {
    setPending(true);
    try {
      await action();
      pushNotice(success, "success");
    } catch (e) {
      const msg = problem(e);
      pushNotice(msg, noticeKind(msg));
    } finally {
      setPending(false);
    }
  }
  const authMismatch = !isAuthenticated && !isLoading && Boolean(isSignedIn);
  return (
    <>
      <header>
        <strong>
          <svg width="36" height="32" viewBox="0 0 36 32" aria-hidden="true">
            <path
              d="M18 16C4 -8 -5 34 14 21M18 16C32 40 41 -2 22 11"
              stroke="currentColor"
              strokeWidth="5"
              fill="none"
              strokeLinecap="round"
            />
          </svg>
          LendLoop
        </strong>
        {isAuthenticated ? (
          <div className="actions">
            <button type="button" onClick={() => open("new")}>
              ＋ List a tool
            </button>
            <UserButton />
          </div>
        ) : authMismatch ? (
          <UserButton />
        ) : (
          !isLoading && (
            <SignInButton mode="modal">
              <button type="button">Sign in to lend or borrow</button>
            </SignInButton>
          )
        )}
      </header>
      <main>
        {authMismatch && (
          <div role="alert" className="notice notice-error">
            <span>
              Signed in to Clerk, but could not verify your session with Convex. Check your Convex auth
              configuration and try again.
            </span>
            <button type="button" className="quiet" onClick={() => window.location.reload()}>
              Retry
            </button>
          </div>
        )}
        {!isAuthenticated && !isLoading && !authMismatch && (
          <section className="hero">
            <div>
              <h1>Share tools with your neighbors.</h1>
            </div>
            <div className="art" aria-hidden="true" />
          </section>
        )}
        {isAuthenticated && (
          <nav aria-label="Views">
            {(Object.keys(views) as View[]).map(
              (key) =>
                (key !== "history" || admin) && (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={view === key}
                    onClick={() => {
                      setView(key);
                      filter("");
                      setNotice(null);
                    }}
                  >
                    {views[key]}
                  </button>
                ),
            )}
          </nav>
        )}
        <section className="title">
          {isAuthenticated ? (
            <h1>{view === "browse" ? "All tools" : views[view]}</h1>
          ) : (
            <h2>Available tools</h2>
          )}
          {view === "browse" && (
            <select
              id="category-filter"
              name="category"
              aria-label="Filter by category"
              value={category}
              onChange={(e) => filter(e.target.value)}
            >
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
        </section>
        {notice && (
          <div
            role={notice.kind === "success" ? "status" : "alert"}
            className={`notice notice-${notice.kind}`}
          >
            <span>{notice.message}</span>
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
        {isLoading || list.status === "LoadingFirstPage" ? (
          <Loading />
        ) : (
          <>
            {!list.results.length && (
              <p className="empty">
                {list.status === "CanLoadMore"
                  ? "No available tools on this page."
                  : view === "mine"
                    ? "List a tool to share it with your neighbors."
                    : browsing
                      ? category
                        ? "No tools in this category yet. Try another category."
                        : isAuthenticated
                          ? "No tools listed yet. List a tool to share it with your neighbors."
                          : "No tools available right now. Check back soon."
                      : "No requests here yet."}
              </p>
            )}
            {browsing ? (
              <div className="grid">
                {tools.results.map((item, i) => (
                  <article key={member(item) ? item.id : i}>
                    <small>{item.category}</small>
                    <h3>{item.name}</h3>
                    {member(item) && (
                      <>
                        <div className="meta">
                          {item.condition}
                          {item.trusted && " · ✓ Trusted Lender"}
                        </div>
                        <p>{item.description}</p>
                        <div className="actions">
                          <b className={item.taken ? "late" : ""}>
                            {item.reserved
                              ? "Reserved later today"
                              : item.taken
                                ? "On loan"
                                : "Available now"}
                          </b>
                          <button type="button" className="quiet" onClick={() => open(item)}>
                            {item.mine ? "Edit" : "Request dates"}
                          </button>
                        </div>
                        {(item.mine || admin) && (
                          <div className="actions">
                            {admin && (
                              <button
                                type="button"
                                className="link"
                                disabled={pending}
                                onClick={() =>
                                  setConfirmation({
                                    title: item.trusted ? "Remove trust badge?" : "Mark lender as trusted?",
                                    message:
                                      (item.trusted ? "Remove trust from" : "Mark as trusted across") +
                                      ` all listings by the lender of ${item.name}?`,
                                    confirmLabel: item.trusted ? "Remove trust" : "Mark trusted",
                                    action: () =>
                                      run(
                                        () => trust({ id: item.id, trusted: !item.trusted }),
                                        "Lender updated.",
                                      ),
                                  })
                                }
                              >
                                {item.trusted ? "Remove trust" : "Mark trusted"}
                              </button>
                            )}
                            <button
                              type="button"
                              className="link"
                              disabled={pending}
                              onClick={() =>
                                setConfirmation({
                                  title: `Remove ${item.name}?`,
                                  message:
                                    "Pending requests will close and borrowers will be notified. Approved loans stay active.",
                                  confirmLabel: "Remove listing",
                                  action: () => run(() => remove({ id: item.id }), "Listing removed."),
                                })
                              }
                            >
                              Remove
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </article>
                ))}
              </div>
            ) : (
              loans.results.map((l) => (
                <article className="loan" key={l.id}>
                  <div>
                    <small className={l.overdue ? "late" : ""}>{l.overdue ? "Overdue" : l.status}</small>
                    <h3>{l.name}</h3>
                    <div>
                      Request #{l.id.slice(0, 8)} {view !== "outgoing" && ` · Borrower ${l.borrowerRef}`}
                    </div>
                    {intervalLabel(l.start, l.end)}
                    <p>{l.activity}</p>
                    {l.reminder && (
                      <b className="late">
                        Reminder posted {l.reminder} · Please return this tool to its lender.
                      </b>
                    )}
                  </div>
                  <div className="actions">
                    {l.canDecide && (
                      <>
                        <button
                          type="button"
                          disabled={pending}
                          aria-label={`Approve ${l.name} request ${l.id.slice(0, 8)}`}
                          onClick={() => run(() => decide({ id: l.id, status: "approved" }), "Approved.")}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="quiet"
                          disabled={pending}
                          aria-label={`Decline ${l.name} request ${l.id.slice(0, 8)}`}
                          onClick={() => run(() => decide({ id: l.id, status: "declined" }), "Declined.")}
                        >
                          Decline
                        </button>
                      </>
                    )}
                    {l.canReturn && (
                      <button
                        type="button"
                        disabled={pending}
                        aria-label={`Mark returned ${l.name} request ${l.id.slice(0, 8)}`}
                        onClick={() =>
                          run(() => decide({ id: l.id, status: "returned" }), "Return recorded.")
                        }
                      >
                        Mark returned
                      </button>
                    )}
                  </div>
                </article>
              ))
            )}
            {list.status === "CanLoadMore" && (
              <button type="button" onClick={() => list.loadMore(20)}>
                Load more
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
            onConfirm={confirmation.action}
            onClose={() => setConfirmation(null)}
          />
        )}
      </main>
    </>
  );
}
