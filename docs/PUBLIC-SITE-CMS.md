# PieceOut public site and content editor

The homepage, print-prep editor, and content editor build together into `dist/`. The public pages load their own assets. Model files are handled locally in `/app/`.

| Page | Address | Who uses it |
| --- | --- | --- |
| Homepage | `/` | Visitors following the workflow, FAQ, and release notes |
| Print prep | `/app/` | Visitors cutting models and preparing supports |
| Content editor | `/admin/` | Maintainers with write access to the GitHub repository |

Sveltia CMS edits the JSON in `content/` and images in `public/site-media/`. It supports the homepage headline, introduction, screenshot and alt text, workflow descriptions, resource links, FAQ, and release notes. Changes to layouts, navigation, and editor features use the usual code review workflow. Sveltia CMS has an MIT license. The starter screenshot uses the repository's CC0 Rook fixture. [Sveltia CMS](https://github.com/sveltia/sveltia-cms) · [Rook miniature trial](samples/MINIATURE-TRIAL.md)

## Try an edit locally

1. From the checkout root, run `npm ci` and `npm run dev -- --host 127.0.0.1` using the Node version in `.nvmrc`. In Windows PowerShell use `npm.cmd` if execution policy blocks the npm script. [Local setup](LOCAL-SETUP.md)
2. In desktop Chrome or Edge, open `http://127.0.0.1:5173/admin/`. Choose **Work with Local Repository** and select the checkout root containing `.git`. Chrome asks for folder access. Use a dedicated branch or worktree for edits you plan to keep.
3. Open **Public site → Homepage**. Edit **Headline** and choose **Replace** under **Hero screenshot**. Use a PNG, JPEG, WebP, or AVIF with a simple filename such as `cutter-workflow.jpg`. Include alt text describing the screenshot. The site preview updates while you edit. Choose **Desktop** for 1280 px or **Mobile** for 390 px.
4. Choose **Save**. Local mode writes the changes to disk. Reload `/` in the same Vite server to see the actual homepage. Follow **Open editor** and select **Load sample** to check that the editor still works.
5. Review `git diff` and `git status --short`. Commit the content and new image on your draft branch if you want to submit it. Run `npm run build` and `npm run test:site` to check the built site and exercise the CMS with an isolated test folder.

The preview uses the homepage template and stylesheet. It shows the current draft alongside saved content from the other entries. When you open **FAQ** or **Release notes**, the preview starts at that section. Use the deployed draft to check page links and the print-prep route. [Sveltia preview templates](https://sveltiacms.app/docs/api/preview-templates)

## Connect Cloudflare Pages once

The repository's production branch is `main`. Use `public-site-cms` for the initial design review. Its preview shows the homepage and editor. Its `/admin/` page points editors to the published site. This keeps the preview from starting GitHub drafts against production.

1. Sign in to [Cloudflare](https://dash.cloudflare.com/) as the account that will own the site. In **Workers & Pages**, create a **Pages** project with **Connect to Git**. Authorize the Cloudflare Pages GitHub integration for `ZhenChiX/piece_out` only. A repository owner or authorized administrator completes this connection. [Pages Git integration](https://developers.cloudflare.com/pages/configuration/git-integration/github-integration/)
2. Set **Production branch** to `main`, **Build command** to `npm run build`, and **Build output directory** to `dist`. Leave **Root directory** at the repository root. The project uses `.nvmrc`. If you set `NODE_VERSION` in the dashboard, use `24.22.3` for both production and previews. [Build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/) · [Build image](https://developers.cloudflare.com/pages/configuration/build-image/)
3. In **Builds & deployments → Configure Preview deployments**, include `public-site-cms` and `cms/*`. Open the Pages preview for `public-site-cms` to review the homepage and check `/app/` before merging. Production builds the homepage and CMS once the site pull request lands on `main`. [Branch controls](https://developers.cloudflare.com/pages/configuration/branch-build-controls/)
4. Use the assigned `pages.dev` address. For a custom domain you already own, add the hostname under **Custom domains** and follow the DNS records Cloudflare provides. [Custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)

## Sign in and publish

For one maintainer, use **Sign in with GitHub** and its access-token option on the published `/admin/` page. Create an expiring fine-grained GitHub token for `ZhenChiX/piece_out` with **Contents** and **Pull requests** read/write. GitHub adds **Metadata** read access. Enter it in the CMS on your site's HTTPS address and keep it out of commits and build variables. [Sveltia GitHub access tokens](https://sveltiacms.app/en/docs/backends/github#access-token)

For GitHub sign-in with a button and consent screen, deploy [Sveltia's authenticator](https://github.com/sveltia/sveltia-cms-auth) on Cloudflare Workers. Register and install its GitHub App only on `piece_out`. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` on that Worker, and set `ALLOWED_DOMAINS` to the exact production hostname. Set `VITE_CMS_AUTH_ORIGIN` to the Worker's public HTTPS origin in the production Pages build variables and redeploy. The variable is shipped in the browser bundle and holds only a URL. The Worker holds the credentials.

1. Open `/admin/` on the production site and sign in. Review the draft in **Desktop** and **Mobile**, then save the entry. The CMS opens a draft branch and pull request targeting `main`.
2. Open the pull request in GitHub and follow its Pages preview to `/`. Check the new copy, screenshot, and FAQ as applicable. Use **Open editor → Load sample** to check the print-prep entry point.
3. Move the draft to review and merge the pull request when the changes and the **Build and smoke test** check pass. You can use the CMS's **Publish** action when the repository rules allow the signed-in maintainer to merge.
4. Cloudflare rebuilds production from `main`. Open the production URL after it finishes. To reverse a published change, revert its pull request through GitHub and let Pages rebuild.

## How the CMS and Codex share the repo

| Manual | Automatic |
| --- | --- |
| Connect Pages, authorize repository access, and set up your chosen CMS sign-in | Git-backed draft branches and pull requests after a remote CMS save |
| Edit and review copy and images, open the preview, and approve a publish | Content validation, browser checks in GitHub Actions, preview build, and rebuild on merge |
| Review code and layout changes with Codex in regular pull requests | The CMS form writes only its configured content paths |

The CMS creates `cms/…` branches. Codex uses the development branches for editor or site code. Editing the same content file on both branches can produce a normal Git merge conflict. Review the pending draft before asking Codex to change the same entry. Resolve a conflict in the pull request and rebuild its preview before merging.

The `cms/` pull request check permits the three content JSON files and supported images in `public/site-media/`. In GitHub branch rules, require **Build and smoke test** and a pull request before merge if you want GitHub to enforce that check. The check runs on CMS-prefixed branches. Repository members' permissions are managed in GitHub. [Protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)

The browser test edits the headline and image, checks both preview widths before saving, and exercises live edits to the FAQ and release notes. It builds a branch preview from the saved homepage and checks the editor from that preview. An offline check with Sveltia's GitHub test backend also verified that **Save** creates a draft with the edited headline and image, and **Publish** merges both together.

## Hosted beta sign-off

Connect Pages, confirm the branch preview, and publish the reviewed site from `main`. Test GitHub sign-in and one real CMS draft through preview, publish, and revert. On the reference Windows PC, import, cut, and export a representative miniature and record the large-mesh results. Review traffic monitoring when these deployment checks are ready. [Project roadmap](../PROJECT_SPEC.md#roadmap-and-sign-off) · [Large-mesh release gate](../PROJECT_SPEC.md#large-mesh-release-gate)
