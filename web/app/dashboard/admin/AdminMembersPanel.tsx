"use client";

import { useEffect, useMemo, useState } from "react";
import { api, type MemberTier, type StudentProfile } from "@/lib/api";
import { useDebounce } from "@/lib/useDebounce";
import MemberIcon from "@/components/dashboard/MemberIcon";
import LoadingBar from "@/components/dashboard/LoadingBar";
import PaginationBar from "@/components/dashboard/PaginationBar";
import MemberRoleRow from "./MemberRoleRow";
import BulkEditMembersModal from "./BulkEditMembersModal";
import styles from "./Admin.module.css";

interface AdminMembersPanelProps {
  token: string;
}

type BoolFilter = "all" | "true" | "false";

function parseBoolFilter(value: BoolFilter): boolean | undefined {
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

export default function AdminMembersPanel({ token }: AdminMembersPanelProps) {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 350);

  const [isMemberFilter, setIsMemberFilter] = useState<BoolFilter>("all");
  const [isAdminFilter, setIsAdminFilter] = useState<BoolFilter>("all");
  const [tierFilter, setTierFilter] = useState<"all" | MemberTier>("all");
  const [verifiedFilter, setVerifiedFilter] = useState<BoolFilter>("all");
  const [batchFilter, setBatchFilter] = useState<string>("all");
  const [trackFilter, setTrackFilter] = useState<string>("all");
  const [minPoints, setMinPoints] = useState<string>("");
  const [maxPoints, setMaxPoints] = useState<string>("");
  const debouncedMinPoints = useDebounce(minPoints, 350);
  const debouncedMaxPoints = useDebounce(maxPoints, 350);

  const [skillFilter, setSkillFilter] = useState<string>("");
  const debouncedSkill = useDebounce(skillFilter, 350);

  const [hasGithub, setHasGithub] = useState(false);
  const [hasLinkedin, setHasLinkedin] = useState(false);
  const [hasKaggle, setHasKaggle] = useState(false);
  const [sortBy, setSortBy] = useState<string>("name_asc");

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [directory, setDirectory] = useState<{
    items: StudentProfile[];
    total: number;
    has_more: boolean;
    available_batches?: number[];
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [revision, setRevision] = useState(0);

  const queryParams = useMemo(() => {
    const parsedMin = debouncedMinPoints.trim() !== "" ? Number(debouncedMinPoints) : undefined;
    const parsedMax = debouncedMaxPoints.trim() !== "" ? Number(debouncedMaxPoints) : undefined;
    const parsedBatch = batchFilter !== "all" ? Number(batchFilter) : undefined;
    return {
      search: debouncedSearch.trim() || undefined,
      is_member: parseBoolFilter(isMemberFilter),
      is_admin: parseBoolFilter(isAdminFilter),
      tier: tierFilter !== "all" ? tierFilter : undefined,
      is_verified: parseBoolFilter(verifiedFilter),
      batch_year: parsedBatch !== undefined && !Number.isNaN(parsedBatch) ? parsedBatch : undefined,
      track: trackFilter !== "all" ? trackFilter : undefined,
      min_points: parsedMin !== undefined && !Number.isNaN(parsedMin) ? parsedMin : undefined,
      max_points: parsedMax !== undefined && !Number.isNaN(parsedMax) ? parsedMax : undefined,
      skill: debouncedSkill.trim() || undefined,
      has_github: hasGithub ? true : undefined,
      has_linkedin: hasLinkedin ? true : undefined,
      has_kaggle: hasKaggle ? true : undefined,
      sort_by: sortBy,
    };
  }, [
    debouncedSearch,
    isMemberFilter,
    isAdminFilter,
    tierFilter,
    verifiedFilter,
    batchFilter,
    trackFilter,
    debouncedMinPoints,
    debouncedMaxPoints,
    debouncedSkill,
    hasGithub,
    hasLinkedin,
    hasKaggle,
    sortBy,
  ]);

  useEffect(() => {
    setPage(1);
  }, [queryParams]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError("");

    api
      .adminDirectory(token, { ...queryParams, page, page_size: pageSize }, controller.signal)
      .then((result) => {
        if (active) {
          setDirectory(result);
          setError("");
        }
      })
      .catch((err) => {
        if (!active || (err instanceof Error && err.name === "AbortError")) return;
        setError(err instanceof Error ? err.message : "Could not load members.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [token, queryParams, page, pageSize, revision]);

  const hasActiveFilters = Boolean(
    search.trim() ||
      isMemberFilter !== "all" ||
      isAdminFilter !== "all" ||
      tierFilter !== "all" ||
      verifiedFilter !== "all" ||
      batchFilter !== "all" ||
      trackFilter !== "all" ||
      minPoints.trim() ||
      maxPoints.trim() ||
      skillFilter.trim() ||
      hasGithub ||
      hasLinkedin ||
      hasKaggle ||
      sortBy !== "name_asc"
  );

  const handleResetFilters = () => {
    setSearch("");
    setIsMemberFilter("all");
    setIsAdminFilter("all");
    setTierFilter("all");
    setVerifiedFilter("all");
    setBatchFilter("all");
    setTrackFilter("all");
    setMinPoints("");
    setMaxPoints("");
    setSkillFilter("");
    setHasGithub(false);
    setHasLinkedin(false);
    setHasKaggle(false);
    setSortBy("name_asc");
    setPage(1);
    setError("");
    setStatusMessage("");
  };

  const handleExportCsv = async () => {
    if (!token) return;
    setExporting(true);
    setError("");
    try {
      const blob = await api.adminExportDirectoryCsv(token, queryParams);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `reinforce-members-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      setStatusMessage(`Exported ${directory?.total ?? 0} matching members to CSV.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to export CSV.");
    } finally {
      setExporting(false);
    }
  };

  const availableBatches = useMemo(() => {
    const fromServer = directory?.available_batches || [];
    if (fromServer.length > 0) return fromServer;
    const set = new Set<number>();
    for (const m of directory?.items || []) {
      if (m.batch_year) set.add(m.batch_year);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [directory]);

  return (
    <div className={styles.card}>
      <div className={styles.cardHeader}>
        <div>
          <h3 className={styles.cardTitle}>
            <MemberIcon name="users" size={18} />
            Member Directory &amp; Role Management
          </h3>
          <div className={styles.cardSubtitle}>
            Filter, audit, manage roles, and export matching club members to CSV. Admin access takes effect after the member signs in again.
          </div>
        </div>
        <div className={styles.memberHeaderActions}>
          {hasActiveFilters && (
            <button
              type="button"
              className={styles.resetFiltersBtn}
              onClick={handleResetFilters}
            >
              Reset Filters
            </button>
          )}
          <button
            type="button"
            className={styles.resetFiltersBtn}
            onClick={() => setBulkEditOpen(true)}
            title="Paste a list of emails to bulk update tier, membership, or admin access"
          >
            <MemberIcon name="users" size={14} />
            Bulk Edit
          </button>
          <button
            type="button"
            className={styles.exportCsvBtn}
            onClick={handleExportCsv}
            disabled={exporting || loading || (directory?.total ?? 0) === 0}
            title="Download all members matching the current filters as CSV"
          >
            <MemberIcon name="download" size={14} />
            {exporting ? "Exporting CSV…" : `Export CSV (${directory?.total ?? 0})`}
          </button>
        </div>
      </div>

      {/* Primary Search Bar */}
      <div className={styles.formGroup}>
        <label className={styles.formLabel} htmlFor="member-search">
          Search members by name, email, Discord, skill, or UID
        </label>
        <input
          id="member-search"
          className={styles.formInput}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setError("");
            setStatusMessage("");
          }}
          placeholder="Name, college email, @discord, Python, UID..."
        />
      </div>

      {/* Rich Filter Controls */}
      <div className={styles.memberFiltersGrid} role="region" aria-label="Member Directory Filters">
        <div className={styles.memberFilterField}>
          <label className={styles.memberFilterLabel} htmlFor="filter-is-member">Club Membership</label>
          <select
            id="filter-is-member"
            className={styles.memberFilterSelect}
            value={isMemberFilter}
            onChange={(e) => setIsMemberFilter(e.target.value as BoolFilter)}
          >
            <option value="all">All</option>
            <option value="true">Club Members Only</option>
            <option value="false">Non-Members Only</option>
          </select>
        </div>

        <div className={styles.memberFilterField}>
          <label className={styles.memberFilterLabel} htmlFor="filter-is-admin">Admin Role</label>
          <select
            id="filter-is-admin"
            className={styles.memberFilterSelect}
            value={isAdminFilter}
            onChange={(e) => setIsAdminFilter(e.target.value as BoolFilter)}
          >
            <option value="all">All</option>
            <option value="true">Admins Only</option>
            <option value="false">Non-Admins Only</option>
          </select>
        </div>

        <div className={styles.memberFilterField}>
          <label className={styles.memberFilterLabel} htmlFor="filter-tier">Club Tier</label>
          <select
            id="filter-tier"
            className={styles.memberFilterSelect}
            value={tierFilter}
            onChange={(e) => setTierFilter(e.target.value as "all" | MemberTier)}
          >
            <option value="all">All Tiers</option>
            <option value="beginner">General Tier</option>
            <option value="advanced">Advanced Tier</option>
          </select>
        </div>

        <div className={styles.memberFilterField}>
          <label className={styles.memberFilterLabel} htmlFor="filter-verified">Discord Link</label>
          <select
            id="filter-verified"
            className={styles.memberFilterSelect}
            value={verifiedFilter}
            onChange={(e) => setVerifiedFilter(e.target.value as BoolFilter)}
          >
            <option value="all">All</option>
            <option value="true">Verified Only</option>
            <option value="false">Unverified Only</option>
          </select>
        </div>

        <div className={styles.memberFilterField}>
          <label className={styles.memberFilterLabel} htmlFor="filter-batch">Graduation Batch</label>
          <select
            id="filter-batch"
            className={styles.memberFilterSelect}
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value)}
          >
            <option value="all">All Batches</option>
            {availableBatches.map((yr) => (
              <option key={yr} value={String(yr)}>
                Batch {yr}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.memberFilterField}>
          <label className={styles.memberFilterLabel} htmlFor="filter-track">Active Track (&gt;0 pts)</label>
          <select
            id="filter-track"
            className={styles.memberFilterSelect}
            value={trackFilter}
            onChange={(e) => setTrackFilter(e.target.value)}
          >
            <option value="all">All Tracks</option>
            <option value="research">Research</option>
            <option value="product">Product</option>
            <option value="kaggle">Kaggle</option>
            <option value="misc">Misc</option>
          </select>
        </div>

        <div className={styles.memberFilterField}>
          <label className={styles.memberFilterLabel} htmlFor="filter-min-pts">Min Points</label>
          <input
            id="filter-min-pts"
            type="number"
            min={0}
            className={styles.memberFilterInput}
            placeholder="e.g. 50"
            value={minPoints}
            onChange={(e) => setMinPoints(e.target.value)}
          />
        </div>

        <div className={styles.memberFilterField}>
          <label className={styles.memberFilterLabel} htmlFor="filter-max-pts">Max Points</label>
          <input
            id="filter-max-pts"
            type="number"
            min={0}
            className={styles.memberFilterInput}
            placeholder="e.g. 500"
            value={maxPoints}
            onChange={(e) => setMaxPoints(e.target.value)}
          />
        </div>

        <div className={styles.memberFilterField}>
          <label className={styles.memberFilterLabel} htmlFor="filter-skill">Skill Tag</label>
          <input
            id="filter-skill"
            type="text"
            className={styles.memberFilterInput}
            placeholder="e.g. PyTorch, Next.js"
            value={skillFilter}
            onChange={(e) => setSkillFilter(e.target.value)}
          />
        </div>

        <div className={styles.memberFilterField}>
          <label className={styles.memberFilterLabel} htmlFor="filter-sort">Sort By</label>
          <select
            id="filter-sort"
            className={styles.memberFilterSelect}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
          >
            <option value="name_asc">Name (A–Z)</option>
            <option value="name_desc">Name (Z–A)</option>
            <option value="points_desc">Points (High–Low)</option>
            <option value="points_asc">Points (Low–High)</option>
            <option value="batch_asc">Batch (Oldest First)</option>
            <option value="batch_desc">Batch (Newest First)</option>
            <option value="newest">Joined (Newest)</option>
            <option value="last_login">Last Active</option>
          </select>
        </div>

        <div className={styles.memberSocialToggles}>
          <span className={styles.memberFilterLabel}>Social Profiles:</span>
          <label className={styles.memberCheckLabel}>
            <input
              type="checkbox"
              checked={hasGithub}
              onChange={(e) => setHasGithub(e.target.checked)}
            />
            Has GitHub
          </label>
          <label className={styles.memberCheckLabel}>
            <input
              type="checkbox"
              checked={hasLinkedin}
              onChange={(e) => setHasLinkedin(e.target.checked)}
            />
            Has LinkedIn
          </label>
          <label className={styles.memberCheckLabel}>
            <input
              type="checkbox"
              checked={hasKaggle}
              onChange={(e) => setHasKaggle(e.target.checked)}
            />
            Has Kaggle
          </label>
        </div>
      </div>

      <LoadingBar loading={loading} />

      {error && (
        <p role="alert" className={styles.memberMessage}>
          {error}{" "}
          <button
            type="button"
            className={styles.smallAction}
            onClick={() => {
              setError("");
              setRevision((value) => value + 1);
            }}
          >
            Retry
          </button>
        </p>
      )}

      {statusMessage && (
        <p role="status" className={styles.memberMessage}>
          {statusMessage}
        </p>
      )}

      <div className={styles.memberResultsBar}>
        <span>
          Showing <strong>{directory?.items.length ?? 0}</strong> of{" "}
          <strong>{directory?.total ?? 0}</strong> matching members
        </span>
      </div>

      <div className={styles.memberList}>
        {directory?.items.map((member) => (
          <MemberRoleRow
            key={`${member.id}-${member.updated_at}`}
            member={member}
            token={token}
            onSaved={(message) => {
              setStatusMessage(message);
              setRevision((value) => value + 1);
            }}
          />
        ))}
        {directory?.items.length === 0 && !error && !loading && (
          <p className={styles.cardSubtitle}>No members match the selected filters.</p>
        )}
      </div>

      {!error && (
        <PaginationBar
          currentPage={page}
          totalItems={directory?.total ?? 0}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
          }}
          pageSizeOptions={[20, 50, 100]}
          itemLabel="members"
          disabled={loading}
        />
      )}

      <BulkEditMembersModal
        token={token}
        open={bulkEditOpen}
        onClose={() => setBulkEditOpen(false)}
        onApplied={(message) => {
          setStatusMessage(message);
          setRevision((value) => value + 1);
        }}
      />
    </div>
  );
}
