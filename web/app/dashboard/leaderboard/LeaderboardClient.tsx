"use client";

import { useState, useEffect, useRef } from "react";

import Link from "next/link";
import MemberIcon from "@/components/dashboard/MemberIcon";
import { safeUrl } from "@/lib/url";
import LoadingBar from "@/components/dashboard/LoadingBar";
import PaginationBar from "@/components/dashboard/PaginationBar";
import { useMember } from "@/lib/useMember";
import { useDebounce } from "@/lib/useDebounce";

import { api, type StudentProfile, type TrackPoints } from "@/lib/api";
import { appCache } from "@/lib/cache";
import { type LeaderboardEntry } from "@/lib/leaderboardData";
import styles from "./Leaderboard.module.css";

function getInitials(name?: string) {
  if (!name) return "MB";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function UserAvatar({
  src,
  name,
  className,
}: {
  src?: string | null;
  name?: string;
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const initials = getInitials(name);

  return (
    <div className={className}>
      {src && src !== failedSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={name || "Member avatar"}
          className={styles.avatarImg}
          onError={() => setFailedSrc(src)}
        />
      ) : (
        initials
      )}
    </div>
  );
}

export default function LeaderboardClient() {
  const { token } = useMember();
  const [viewMode, setViewMode] = useState<"LEADERBOARD" | "DIRECTORY">("LEADERBOARD");
  const [selectedTrack, setSelectedTrack] = useState<"total" | "research" | "product" | "kaggle">("total");
  const [selectedTier, setSelectedTier] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearch = useDebounce(searchQuery, 400);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [totalCount, setTotalCount] = useState(0);

  const currentCacheKey = `leaderboard:${viewMode}:${selectedTrack}:${selectedTier}:${debouncedSearch.trim()}:${page}:${pageSize}`;
  const initialCached = appCache.get<{ items: StudentProfile[]; total: number }>(currentCacheKey);

  const [selectedMember, setSelectedMember] = useState<StudentProfile | null>(null);
  const [members, setMembers] = useState<StudentProfile[]>(() => initialCached?.data?.items || []);
  const [globalRankMap, setGlobalRankMap] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(() => !initialCached);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const isSearching = searchQuery !== debouncedSearch || (loading && Boolean(searchQuery.trim()));

  const prevFilterRef = useRef({ debouncedSearch, viewMode, selectedTrack, selectedTier });

  useEffect(() => {
    if (!token) return;
    const prev = prevFilterRef.current;
    const filterChanged =
      prev.debouncedSearch !== debouncedSearch ||
      prev.viewMode !== viewMode ||
      prev.selectedTrack !== selectedTrack ||
      prev.selectedTier !== selectedTier;

    if (filterChanged) {
      prevFilterRef.current = { debouncedSearch, viewMode, selectedTrack, selectedTier };
      if (page !== 1) {
        setPage(1);
        return;
      }
    }

    const cacheKey = `leaderboard:${viewMode}:${selectedTrack}:${selectedTier}:${debouncedSearch.trim()}:${page}:${pageSize}`;
    const cached = appCache.get<{ items: StudentProfile[]; total: number }>(cacheKey);
    const force = reloadTick > 0;

    let active = true;
    if (!cached || force) {
      setLoading(true);
    } else {
      setMembers(cached.data.items);
      setTotalCount(cached.data.total);
      setLoading(false);
    }
    setError(null);

    Promise.allSettled([
      appCache.fetch(
        `browseUsers:${debouncedSearch.trim()}:${viewMode}:${selectedTrack}:${selectedTier}:${page}:${pageSize}`,
        () =>
          api.browseUsers(token, {
            search: debouncedSearch.trim() || undefined,
            track: viewMode === "LEADERBOARD" && selectedTrack !== "total" ? selectedTrack : undefined,
            tier: selectedTier === "advanced" || selectedTier === "beginner" ? selectedTier : undefined,
            is_member: selectedTier === "open" ? false : undefined,
            page,
            page_size: pageSize,
          }),
        { ttl: 2 * 60 * 1000, tags: ["leaderboard", "users"], force }
      ),
      appCache.fetch(
        "leaderboard:contributions:100",
        () => api.getContributionLeaderboard(token, 100),
        { ttl: 2 * 60 * 1000, tags: ["leaderboard"], force }
      ),
      appCache.fetch(
        `leaderboard:ranks:${selectedTrack}`,
        () => api.leaderboard(token, selectedTrack, 100),
        { ttl: 2 * 60 * 1000, tags: ["leaderboard", "users"], force }
      ),
    ])
      .then(async ([usersResult, contribResult, ranksResult]) => {
        if (!active) return;
        const nextRankMap: Record<string, number> = {};
        if (ranksResult.status === "fulfilled" && ranksResult.value?.entries) {
          for (const entry of ranksResult.value.entries as Array<{ id?: string; rank?: number }>) {
            if (entry.id && typeof entry.rank === "number") {
              nextRankMap[entry.id] = entry.rank;
            }
          }
        }
        if (selectedTrack === "total" && contribResult.status === "fulfilled" && Array.isArray(contribResult.value)) {
          contribResult.value.forEach((c, idx) => {
            if (c.user_id && nextRankMap[c.user_id] === undefined) {
              nextRankMap[c.user_id] = idx + 1;
            }
          });
        }
        if (Object.keys(nextRankMap).length > 0) {
          setGlobalRankMap(nextRankMap);
        }
        if (usersResult.status === "fulfilled" && usersResult.value?.items) {
          setError(null);
          let items = usersResult.value.items;
          if (contribResult.status === "fulfilled" && Array.isArray(contribResult.value)) {
            const contribMap = new Map<string, number>();
            contribResult.value.forEach((c) => {
              if (c.user_id) contribMap.set(c.user_id, c.points);
            });
            items = items.map((m) => {
              const liveTotal = contribMap.get(m.id) ?? (m.email ? contribMap.get(m.email) : undefined);
              if (liveTotal !== undefined && (!m.points || m.points.total < liveTotal)) {
                return {
                  ...m,
                  points: {
                    ...(m.points || { research: 0, product: 0, kaggle: 0, misc: 0 }),
                    total: liveTotal,
                  },
                };
              }
              return m;
            });
          }
          const total = usersResult.value.total ?? items.length;
          appCache.set(cacheKey, { items, total }, { ttl: 2 * 60 * 1000, tags: ["leaderboard", "users"] });
          setMembers(items);
          setTotalCount(total);
          setLoading(false);
        } else if (!cached) {
          try {
            const fallback = await api.leaderboard(token, selectedTrack === "total" ? "total" : selectedTrack, 50);
            if (active && fallback?.entries && fallback.entries.length > 0) {
              const fallbackItems: StudentProfile[] = fallback.entries.map((e: any) => ({
                id: e.id,
                full_name: e.full_name,
                avatar_url: e.avatar_url,
                tier: e.tier,
                is_member: e.is_member,
                points: e.points,
                is_verified: Boolean(e.is_verified),
                skills: Array.isArray(e.skills) ? e.skills : [],
                social_links: e.social_links || {},
              }));
              setError(null);
              setMembers(fallbackItems);
              setTotalCount(fallback.total ?? fallbackItems.length);
              return;
            }
          } catch {
            // ignore fallback error
          }
          if (active) {
            if (usersResult.status === "rejected") {
              setError("Unable to load leaderboard data. Please check your network connection and try again.");
            }
            setMembers([]);
            setTotalCount(0);
          }
        }
      })
      .catch(() => {
        if (!active) return;
        setError("Unable to load leaderboard data. Please check your network connection and try again.");
        setMembers([]);
        setTotalCount(0);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token, debouncedSearch, viewMode, selectedTrack, selectedTier, page, pageSize, reloadTick]);

  // Compute leaderboard entries sorted by selected track score, preserving global rank when filtered
  const isFiltered = Boolean(debouncedSearch.trim()) || selectedTier !== "all";
  const sortedLeaderboard: Array<Omit<LeaderboardEntry, "rank"> & { rank: number | null }> = [...members]
    .map((m) => {
      const points: TrackPoints = m.points || { total: 0, research: 0, product: 0, kaggle: 0, misc: 0 };
      return {
        id: m.id || m.email || "",
        full_name: m.full_name || "Club Member",
        avatar_url: m.avatar_url,
        is_member: Boolean(m.is_member),
        tier: m.tier || "beginner",
        points,
        rank: null as number | null,
      };
    })
    .sort((a, b) => {
      const scoreA = a.points[selectedTrack] ?? a.points.total;
      const scoreB = b.points[selectedTrack] ?? b.points.total;
      return scoreB - scoreA;
    })
    .map((entry, idx) => ({
      ...entry,
      rank: globalRankMap[entry.id] ?? (isFiltered ? null : (page - 1) * pageSize + idx + 1),
    }));

  // Directory filtered list
  const filteredDirectory = members;

  const getDominantTrackClass = (points?: TrackPoints) => {
    if (!points) return styles.trackPillRes;
    const { research = 0, product = 0, kaggle = 0 } = points;
    if (research >= product && research >= kaggle) return styles.trackPillRes;
    if (product >= research && product >= kaggle) return styles.trackPillProd;
    return styles.trackPillKag;
  };

  const openProfileModal = (memberId: string) => {
    const found = members.find((m) => m.id === memberId || m.email === memberId);
    if (found) setSelectedMember(found);
  };

  return (
    <div className={styles.pageContainer}>
      {/* Header Row: Title & View Switcher */}

      <div className={styles.headerRow}>
        <div className={styles.titleGroup}>
          <h1 className={styles.pageTitle}>LEADERBOARD & DIRECTORY</h1>
          <p className={styles.pageSubtitle}>
            {viewMode === "LEADERBOARD"
              ? "Rankings of club builders, sprint contributors, and domain masters."
              : "Search and browse the student member directory and collaborative profiles."}
          </p>
        </div>

        {/* View Switcher Tabs */}
        <div className={styles.viewSwitcher} role="tablist" aria-label="Page View Mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "LEADERBOARD"}
            onClick={() => setViewMode("LEADERBOARD")}
            className={`${styles.viewTabBtn} ${viewMode === "LEADERBOARD" ? styles.viewTabActive : ""}`}
          >
            <MemberIcon name="award" size={15} />
            <span>RANKINGS</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "DIRECTORY"}
            onClick={() => setViewMode("DIRECTORY")}
            className={`${styles.viewTabBtn} ${viewMode === "DIRECTORY" ? styles.viewTabActive : ""}`}
          >
            <MemberIcon name="users" size={15} />
            <span>BROWSE MEMBERS</span>
          </button>
        </div>
      </div>

      {/* Filter Row: Track Tabs & Search Box */}
      <div
        className={styles.filterRow}
        style={{ justifyContent: viewMode === "DIRECTORY" ? "flex-end" : "space-between" }}
      >
        {/* Track Pills (shown only on Leaderboard rankings) */}
        {viewMode === "LEADERBOARD" && (
          <div className={styles.trackTabs}>
            <button
              type="button"
              onClick={() => setSelectedTrack("total")}
              className={`${styles.trackBtn} ${selectedTrack === "total" ? styles.trackBtnActiveTotal : ""}`}
            >
              OVERALL SCORE
            </button>

            <button
              type="button"
              onClick={() => setSelectedTrack("research")}
              className={`${styles.trackBtn} ${selectedTrack === "research" ? styles.trackBtnActiveResearch : ""}`}
            >
              RESEARCH TRACK
            </button>

            <button
              type="button"
              onClick={() => setSelectedTrack("product")}
              className={`${styles.trackBtn} ${selectedTrack === "product" ? styles.trackBtnActiveProduct : ""}`}
            >
              PRODUCT TRACK
            </button>

            <button
              type="button"
              onClick={() => setSelectedTrack("kaggle")}
              className={`${styles.trackBtn} ${selectedTrack === "kaggle" ? styles.trackBtnActiveKaggle : ""}`}
            >
              KAGGLE TRACK
            </button>
          </div>
        )}

        {/* Search & Tier Controls */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "10px",
            flexWrap: "wrap",
            marginLeft: viewMode === "DIRECTORY" ? "auto" : undefined,
          }}
        >
          <div className={styles.searchBox}>
            {isSearching ? (
              <div className={styles.searchSpinner} />
            ) : (
              <MemberIcon name="filter" size={14} />
            )}
            <input
              type="text"
              placeholder="Search by name, skill, or bio..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={styles.searchInput}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "#656570",
                  cursor: "pointer",
                  padding: "0 4px",
                  fontSize: "12px",
                  lineHeight: 1,
                }}
                title="Clear search"
              >
                ✕
              </button>
            )}
          </div>

          <select
            value={selectedTier}
            onChange={(e) => setSelectedTier(e.target.value)}
            className={styles.trackBtn}
            style={{ cursor: "pointer", outline: "none" }}
            aria-label="Filter by member tier"
          >
            <option value="all">ALL TIERS</option>
            <option value="advanced">ADVANCED</option>
            <option value="beginner">GENERAL</option>
            <option value="open">OPEN</option>
          </select>
        </div>
      </div>

      {/* VIEW MODE 1: LEADERBOARD RANKINGS */}
      {viewMode === "LEADERBOARD" && (
        <>
          {/* Full Rankings Table */}
          <section className={styles.tableCard} aria-label="Ecosystem Rankings List">
            <LoadingBar loading={loading} />
            <div className={styles.tableHeader}>
              <span>RANK</span>
              <span>MEMBER</span>
              <span className={styles.tierCol}>TIER</span>
              <span className={styles.trackCol}>TRACK BREAKDOWN</span>
              <span style={{ textAlign: "right" }}>SCORE</span>
              <span style={{ textAlign: "right" }}>PROFILE</span>
            </div>

            <div
              className={styles.tableBody}
              style={{
                opacity: loading && members.length > 0 ? 0.65 : 1,
                transition: "opacity 0.2s ease",
              }}
            >
              {loading && members.length === 0 ? (
                <div style={{ padding: "48px 24px", textAlign: "center", color: "#8c8c98", fontSize: "0.85rem" }}>
                  <div className={styles.searchSpinner} style={{ margin: "0 auto 12px" }} />
                  <span>Loading leaderboard rankings…</span>
                </div>
              ) : error ? (
                <div style={{ padding: "48px 24px", textAlign: "center", color: "#e05252", fontSize: "0.85rem" }}>
                  <p style={{ margin: "0 0 12px" }}>{error}</p>
                  <button
                    type="button"
                    onClick={() => setReloadTick((t) => t + 1)}
                    className={styles.trackBtn}
                    style={{ cursor: "pointer", borderColor: "#E5B731", color: "#E5B731" }}
                  >
                    Retry loading
                  </button>
                </div>
              ) : sortedLeaderboard.length === 0 ? (
                <div style={{ padding: "48px 24px", textAlign: "center", color: "#8c8c98", fontSize: "0.85rem" }}>
                  No members found on the leaderboard matching your search or filters.
                </div>
              ) : (
                sortedLeaderboard.map((entry) => {
                  const originalMember = members.find((m) => m.id === entry.id || m.email === entry.id);
                  return (
                    <div
                      key={entry.id}
                      className={styles.tableRow}
                      onClick={() => openProfileModal(entry.id)}
                    >
                      {/* Rank */}
                      <span className={`${styles.rankNumber} ${entry.rank && entry.rank <= 3 ? styles.rankGold : ""}`}>
                        {entry.rank === 1 ? "🥇 1" : entry.rank === 2 ? "🥈 2" : entry.rank === 3 ? "🥉 3" : entry.rank ? `#${entry.rank}` : "—"}
                      </span>

                      {/* Member Details */}
                      <div className={styles.memberCol}>
                        <UserAvatar
                          src={entry.avatar_url}
                          name={entry.full_name}
                          className={styles.tableAvatar}
                        />
                        <div className={styles.memberNameGroup}>
                          <span className={styles.memberNameText}>
                            {entry.full_name}
                          </span>
                          <span className={styles.memberBioMuted}>
                            {originalMember?.bio || (entry.is_member ? "Reinforce Club Member" : "")}
                          </span>
                        </div>
                      </div>

                      {/* Tier */}
                      <div className={styles.tierCol}>
                        <span className={`${styles.tierChip} ${!entry.is_member ? styles.tierOpen : entry.tier === "advanced" ? styles.tierAdvanced : styles.tierGeneral}`}>
                          {!entry.is_member ? "OPEN" : entry.tier === "advanced" ? "ADVANCED" : "GENERAL"}
                        </span>
                      </div>

                      {/* Track Breakdown */}
                      <div className={styles.trackCol}>
                        <div className={styles.trackPillsGroup}>
                          <span className={styles.trackPillRes}>R: {entry.points.research}</span>
                          <span className={styles.trackPillProd}>P: {entry.points.product}</span>
                          <span className={styles.trackPillKag}>K: {entry.points.kaggle}</span>
                        </div>
                      </div>

                      {/* Score */}
                      <div className={styles.scoreCol}>
                        {entry.points[selectedTrack] ?? entry.points.total} PTS
                      </div>

                      {/* View Profile Action */}
                      <div className={styles.actionCol}>
                        <Link
                          href={`/dashboard/profile?id=${encodeURIComponent(entry.id)}`}
                          className={styles.rowViewProfileBtn}
                          onClick={(e) => e.stopPropagation()}
                        >
                          View Profile →
                        </Link>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Reusable Pagination */}
          <PaginationBar
            currentPage={page}
            totalItems={totalCount}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(newSize) => {
              setPageSize(newSize);
              setPage(1);
            }}
            pageSizeOptions={[20, 50]}
            itemLabel="members"
            disabled={loading}
          />
        </>
      )}

      {/* VIEW MODE 2: BROWSE DIRECTORY */}
      {viewMode === "DIRECTORY" && (
        <>
          <LoadingBar loading={loading} />
          <section
            className={styles.directoryGrid}
            aria-label="Student Member Directory"
            style={{
              opacity: loading && members.length > 0 ? 0.65 : 1,
              transition: "opacity 0.2s ease",
            }}
          >
            {loading && members.length === 0 ? (
              <div className={styles.tableCard} style={{ gridColumn: "1 / -1", padding: "48px 24px", textAlign: "center", color: "#8c8c98", fontSize: "0.85rem" }}>
                <div className={styles.searchSpinner} style={{ margin: "0 auto 12px" }} />
                <span>Searching student member directory…</span>
              </div>
            ) : error ? (
              <div className={styles.tableCard} style={{ gridColumn: "1 / -1", padding: "48px 24px", textAlign: "center", color: "#e05252", fontSize: "0.85rem" }}>
                <p style={{ margin: "0 0 12px" }}>{error}</p>
                <button
                  type="button"
                  onClick={() => setReloadTick((t) => t + 1)}
                  className={styles.trackBtn}
                  style={{ cursor: "pointer", borderColor: "#E5B731", color: "#E5B731" }}
                >
                  Retry loading
                </button>
              </div>
            ) : filteredDirectory.length === 0 ? (
              <div className={styles.tableCard} style={{ gridColumn: "1 / -1", padding: "48px 24px", textAlign: "center", color: "#8c8c98", fontSize: "0.85rem" }}>
                No student profiles found matching your search or filters.
              </div>
            ) : (
              filteredDirectory.map((member) => (
                <article
                  key={member.id || member.email}
                  className={styles.memberCard}
                  onClick={() => setSelectedMember(member)}
                >
                  {/* Card Top: Avatar & Name */}
                  <div className={styles.memberCardTop}>
                    <div className={styles.memberCardHeader}>
                      <UserAvatar
                        src={member.avatar_url}
                        name={member.full_name}
                        className={styles.cardAvatar}
                      />
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <h2 style={{ fontSize: "0.96rem", fontWeight: "800", color: "#ffffff", margin: 0 }}>
                            {member.full_name}
                          </h2>
                        </div>
                        <span style={{ fontSize: "0.68rem", color: "#8c8c98" }}>
                          {member.batch_year ? <>Batch &apos;{String(member.batch_year).slice(-2)} • </> : null}{!member.is_member ? "OPEN" : member.tier === "advanced" ? "ADVANCED" : "GENERAL"}
                        </span>
                      </div>
                    </div>

                    <span className={getDominantTrackClass(member.points)}>
                      {member.points?.total || 0} PTS
                    </span>
                  </div>

                  {/* Bio */}
                  <p className={styles.cardBio}>
                    {member.bio || (member.is_member ? "Active contributor and project builder in Reinforce SST guild." : "")}
                  </p>

                  {/* Skills Tags */}
                  <div className={styles.skillsRow}>
                    {member.skills?.slice(0, 4).map((skill, idx) => (
                      <span key={idx} className={styles.skillPill}>
                        {skill}
                      </span>
                    ))}
                    {(member.skills?.length || 0) > 4 && (
                      <span className={styles.skillPill}>
                        +{(member.skills?.length || 0) - 4}
                      </span>
                    )}
                  </div>

                  {/* Card Footer: Social Links & Action */}
                  <div className={styles.cardFooter}>
                    <div className={styles.cardSocialLinks}>
                      {safeUrl(member.social_links?.github) && (
                        <a
                          href={safeUrl(member.social_links?.github)!}
                          target="_blank"
                          rel="noreferrer"
                          className={styles.socialIconBtn}
                          onClick={(e) => e.stopPropagation()}
                          title="GitHub Profile"
                        >
                          <MemberIcon name="github" size={14} />
                        </a>
                      )}
                      {Boolean(member.is_verified && member.discord_id && (member.social_links?.discord || member.discord_id)) && (
                        <span className={styles.socialIconBtn} title={`Discord: ${member.social_links?.discord || member.discord_id}`}>
                          <MemberIcon name="discord" size={14} />
                        </span>
                      )}
                    </div>

                    <Link
                      href={`/dashboard/profile?id=${encodeURIComponent(member.id || member.email || "")}`}
                      className={styles.rowViewProfileBtn}
                      onClick={(e) => e.stopPropagation()}
                    >
                      VIEW PROFILE →
                    </Link>
                  </div>
                </article>
              ))
            )}
          </section>

          {/* Reusable Pagination */}
          <PaginationBar
            currentPage={page}
            totalItems={totalCount}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(newSize) => {
              setPageSize(newSize);
              setPage(1);
            }}
            pageSizeOptions={[20, 50]}
            itemLabel="profiles"
            disabled={loading}
          />
        </>
      )}


      {/* Member Profile Preview Modal */}
      {selectedMember && (
        <div className={styles.modalBackdrop} onClick={() => setSelectedMember(null)}>
          <div
            className={styles.modalContent}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-labelledby="profile-modal-title"
          >
            <button
              type="button"
              className={styles.modalCloseBtn}
              onClick={() => setSelectedMember(null)}
              aria-label="Close profile drawer"
            >
              ✕
            </button>

            {/* Profile Hero Header */}
            <div className={styles.profileHero}>
              <UserAvatar
                src={selectedMember.avatar_url}
                name={selectedMember.full_name}
                className={styles.profileAvatarLarge}
              />
              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <h2 id="profile-modal-title" style={{ fontSize: "1.25rem", fontWeight: "900", color: "#ffffff", margin: 0 }}>
                    {selectedMember.full_name}
                  </h2>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span className={`${styles.tierChip} ${!selectedMember.is_member ? styles.tierOpen : selectedMember.tier === "advanced" ? styles.tierAdvanced : styles.tierGeneral}`}>
                    {!selectedMember.is_member ? "OPEN" : selectedMember.tier === "advanced" ? "ADVANCED" : "GENERAL"}
                  </span>
                  {selectedMember.batch_year ? (
                    <span style={{ fontSize: "0.75rem", color: "#8c8c98" }}>
                      Batch of {selectedMember.batch_year}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Track Points Grid */}
            <div className={styles.profilePointsGrid}>
              <div className={styles.pointsBox}>
                <span className={styles.pointsBoxLabel}>Total Merit</span>
                <span className={styles.pointsBoxValue} style={{ color: "var(--brand, #E5B731)" }}>
                  {selectedMember.points?.total || 0}
                </span>
              </div>
              <div className={styles.pointsBox}>
                <span className={styles.pointsBoxLabel}>Research</span>
                <span className={styles.pointsBoxValue} style={{ color: "#f87171" }}>
                  {selectedMember.points?.research || 0}
                </span>
              </div>
              <div className={styles.pointsBox}>
                <span className={styles.pointsBoxLabel}>Product</span>
                <span className={styles.pointsBoxValue} style={{ color: "#4ade80" }}>
                  {selectedMember.points?.product || 0}
                </span>
              </div>
              <div className={styles.pointsBox}>
                <span className={styles.pointsBoxLabel}>Kaggle</span>
                <span className={styles.pointsBoxValue} style={{ color: "#38c8ff" }}>
                  {selectedMember.points?.kaggle || 0}
                </span>
              </div>
            </div>

            {/* Bio Section */}
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <span style={{ fontSize: "0.7rem", fontWeight: "800", color: "#70707a", textTransform: "uppercase" }}>
                About & Research Interests
              </span>
              <p style={{ fontSize: "0.84rem", color: "#d2d2dc", margin: 0, lineHeight: 1.6 }}>
                {selectedMember.bio || "No biography provided yet."}
              </p>
            </div>

            {/* Technical Skills */}
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <span style={{ fontSize: "0.7rem", fontWeight: "800", color: "#70707a", textTransform: "uppercase" }}>
                Verified Skills & Technologies
              </span>
              <div className={styles.skillsRow}>
                {selectedMember.skills && selectedMember.skills.length > 0 ? (
                  selectedMember.skills.map((skill, idx) => (
                    <span key={idx} className={styles.skillPill} style={{ padding: "4px 10px", fontSize: "0.74rem" }}>
                      {skill}
                    </span>
                  ))
                ) : (
                  <span style={{ fontSize: "0.78rem", color: "#70707a" }}>No skills listed</span>
                )}
              </div>
            </div>

            {/* Social & Guild Presence */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: "12px", borderTop: "1px solid #1e1e24" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                {safeUrl(selectedMember.social_links?.github) && (
                  <a
                    href={safeUrl(selectedMember.social_links?.github)!}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: "#9da3ae", textDecoration: "none", fontSize: "0.78rem", display: "inline-flex", alignItems: "center", gap: "6px" }}
                  >
                    <MemberIcon name="github" size={14} />
                    GitHub
                  </a>
                )}
                {safeUrl(selectedMember.social_links?.linkedin) && (
                  <a
                    href={safeUrl(selectedMember.social_links?.linkedin)!}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: "#9da3ae", textDecoration: "none", fontSize: "0.78rem", display: "inline-flex", alignItems: "center", gap: "6px" }}
                  >
                    LinkedIn
                  </a>
                )}
                {Boolean(selectedMember.is_verified && selectedMember.discord_id && (selectedMember.social_links?.discord || selectedMember.discord_id)) && (
                  <span style={{ color: "#9da3ae", fontSize: "0.78rem", display: "inline-flex", alignItems: "center", gap: "6px" }}>
                    <MemberIcon name="discord" size={14} />
                    {selectedMember.social_links?.discord || selectedMember.discord_id}
                  </span>
                )}
              </div>

              <Link
                href={`/dashboard/profile?id=${encodeURIComponent(selectedMember.id || selectedMember.email || "")}`}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  background: "var(--brand, #E5B731)",
                  color: "#0c0c0e",
                  padding: "6px 14px",
                  borderRadius: "8px",
                  fontSize: "0.76rem",
                  fontWeight: "800",
                  textDecoration: "none",
                  boxShadow: "0 3px 10px rgba(229, 183, 49, 0.25)",
                }}
              >
                View Full Profile →
              </Link>

            </div>
          </div>
        </div>
      )}
    </div>
  );
}
