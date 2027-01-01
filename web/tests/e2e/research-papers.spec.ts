import { test, expect, data } from "./fixtures/app";

/**
 * Research papers share the `blogs` collection with kind="research_paper" and
 * paper details. Pending research submissions appear in the Admin Publications
 * moderation queue for approval.
 */
const paper = {
  ...data.article,
  id: "paper-1",
  slug: "scaling-laws-revisited",
  title: "Scaling laws revisited",
  summary: "Our reading-group write-up of a scaling-laws paper.",
  kind: "research_paper",
  status: "published",
  paper: {
    paper_type: "paper",
    authors: ["Ada Rao", "Vik Iyer"],
    venue: "NeurIPS 2025 Workshop",
    paper_url: "https://arxiv.org/abs/2509.01234",
  },
};

const pendingPaper = {
  ...paper,
  id: "paper-pending-1",
  slug: "sparse-attention-preprint",
  title: "Sparse attention preprint",
  status: "pending_review",
  paper: {
    paper_type: "preprint",
    authors: ["Ada Rao", "Vik Iyer"],
    venue: "arXiv 2026",
    paper_url: "https://arxiv.org/abs/2601.00001",
  },
};

test.beforeEach(async ({ app }) => {
  app.world.articles = [{ ...data.article, status: "published" }, { ...paper }, { ...pendingPaper }];
});

test("a paper's page shows its authors, venue and a safe link", async ({ page, app }) => {
  await app.enter(`/dashboard/articles/${paper.slug}`);
  const details = page.getByRole("region", { name: "Paper details" });
  await expect(details.getByText("Ada Rao, Vik Iyer")).toBeVisible();
  await expect(details.getByText("NeurIPS 2025 Workshop")).toBeVisible();
  const link = details.getByRole("link", { name: /Read the paper/ });
  await expect(link).toHaveAttribute("href", paper.paper.paper_url);
  await expect(link).toHaveAttribute("rel", /noopener/);
});

test("a paper link that is not a web address is never rendered", async ({ page, app }) => {
  app.world.articles = [{ ...paper, paper: { ...paper.paper, paper_url: "javascript:alert(1)" } }];
  await app.enter(`/dashboard/articles/${paper.slug}`);
  await expect(page.getByRole("region", { name: "Paper details" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Read the paper/ })).toHaveCount(0);
});

test("a member can upvote an article", async ({ page, app }) => {
  await app.enter(`/dashboard/articles/${data.article.slug}`);
  const vote = page.getByRole("button", { name: /Upvote/ });
  await vote.click();
  await expect(vote).toHaveAttribute("aria-pressed", "true");
  await expect(vote).toHaveText(/13/);
});

test("an admin can approve a pending research submission from the moderation panel", async ({ page, app }) => {
  app.world.profile = { ...data.adminProfile };
  await app.enter("/dashboard/admin?tab=articles");
  await expect(page.getByRole("heading", { name: "Articles & Research Moderation" })).toBeVisible();
  await expect(page.getByRole("heading", { name: pendingPaper.title })).toBeVisible();
  await page.getByRole("button", { name: "Approve & Publish" }).click();

  await expect
    .poll(() => app.world.calls.find(call => call.method === "POST" && call.path === `/blogs/${pendingPaper.id}/review`))
    .toBeTruthy();
  const reviewCall = app.world.calls.find(call => call.method === "POST" && call.path === `/blogs/${pendingPaper.id}/review`);
  expect(reviewCall?.body).toMatchObject({ action: "approve" });
  expect(app.problems, app.problems.join("\n")).toEqual([]);
});
