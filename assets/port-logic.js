// ============================================
// CONFIGURATION
// ============================================

const GITHUB_USERNAME = 'h0tp-ftw';
const FEATURED_PROJECTS_COUNT = 6;
const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;'
    })[character]);
}

// Static snapshots generated daily by .github/workflows/snapshot-github-data.yml.
// Visitors read these instead of GitHub's unauthenticated API (60 req/hr/IP), so
// the data-driven sections stay fast and never break under traffic. Each function
// below falls back to the live API if its snapshot is missing or empty (e.g. before
// the first Action run on a fork).
const DATA_BASE = 'assets/data';
const snapshotCache = {};

function usableSnapshot(data) {
    return data && (Array.isArray(data) ? data.length > 0 : Object.keys(data).length > 0) ? data : null;
}

// The same snapshot as a script file (assets/data/snapshot.js, written by the same
// job). A page can load a script where it cannot fetch JSON — above all when
// index.html is opened straight from disk. Only requested after a JSON fetch failed.
let embeddedSnapshotPromise = null;

function loadEmbeddedSnapshot() {
    if (!embeddedSnapshotPromise) {
        embeddedSnapshotPromise = new Promise(resolve => {
            if (window.GITHUB_SNAPSHOT) { resolve(window.GITHUB_SNAPSHOT); return; }
            const script = document.createElement('script');
            script.src = `${DATA_BASE}/snapshot.js`;
            script.onload = () => resolve(window.GITHUB_SNAPSHOT || null);
            script.onerror = () => resolve(null);
            document.head.appendChild(script);
        });
    }
    return embeddedSnapshotPromise;
}

const snapshotInFlight = {};

function loadSnapshot(name) {
    if (name in snapshotCache) return Promise.resolve(snapshotCache[name]);
    // Several features ask for the same snapshot while the page loads (sections, terminal,
    // palette): they all share one request instead of each starting their own.
    if (snapshotInFlight[name]) return snapshotInFlight[name];
    snapshotInFlight[name] = (async () => {
        let reached = false;      // the file answered; if we still end up in catch, it is damaged
        try {
            const res = await fetch(`${DATA_BASE}/${name}.json`, { cache: 'no-cache' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            reached = true;
            snapshotCache[name] = usableSnapshot(await res.json());
        } catch (error) {
            const embedded = await loadEmbeddedSnapshot();
            snapshotCache[name] = usableSnapshot(embedded && embedded[name]);
            // A list that is simply empty (the guestbook before anyone has signed) is not a problem,
            // and not every section has a live fallback, so the message does not promise one.
            const validButEmpty = embedded && Array.isArray(embedded[name]);
            if (reached) {
                console.warn(`[snapshot] ${DATA_BASE}/${name}.json could not be read (damaged file?):`, error.message);
            } else if (!snapshotCache[name] && !validButEmpty) {
                console.warn(`[snapshot] ${name} is not available from ${DATA_BASE}/ (a section with a live fallback will use it):`, error.message);
            }
        }
        delete snapshotInFlight[name];
        return snapshotCache[name];
    })();
    return snapshotInFlight[name];
}

// Last resort for the live-API fallback below. GitHub allows a browser only 60
// unauthenticated requests per hour, so whatever the live API did return is kept
// in this browser: for an hour it is reused instead of asking again, and if GitHub
// refuses (rate limit, offline) the last good answer is shown however old it is.
const LIVE_CACHE_TTL = 60 * 60 * 1000;
const LIVE_CACHE_PREFIX = 'gh-live:v1:';
// Set when a live request failed and nothing was remembered either, so the page can
// say "couldn't load" (with Retry) instead of "nothing to show".
const liveFetchFailed = {};

function readLiveCache(key, maxAge) {
    try {
        const saved = JSON.parse(localStorage.getItem(LIVE_CACHE_PREFIX + key));
        if (!saved || typeof saved.t !== 'number' || !Array.isArray(saved.d) || saved.d.length === 0) return null;
        // Anything that is not a list of plain objects with the expected name is not ours.
        const field = key === 'following' ? 'login' : 'full_name';
        if (!saved.d.every(item => item && typeof item === 'object' && typeof item[field] === 'string')) return null;
        if (maxAge && Date.now() - saved.t > maxAge) return null;
        // Through the same trimming as on the way in, so numbers are numbers again.
        return saved.d.map(key === 'following' ? slimUser : slimRepo);
    } catch (_) {
        return null;
    }
}

function writeLiveCache(key, data) {
    try {
        localStorage.setItem(LIVE_CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), d: data }));
    } catch (_) {
        // Storage full or unavailable: the cache is only a nicety.
    }
}

function slimRepo(r) {
    return {
        name: String(r.name || ''),
        full_name: String(r.full_name || ''),
        description: r.description || null,
        html_url: r.html_url,
        language: r.language || null,
        stargazers_count: Number(r.stargazers_count) || 0,
        forks_count: Number(r.forks_count) || 0,
        fork: !!r.fork,
        owner: { login: r.owner && r.owner.login },
        topics: Array.isArray(r.topics) ? r.topics.filter(t => typeof t === 'string').slice(0, 12) : [],
        homepage: r.homepage || null,
        pushed_at: r.pushed_at || null,
        created_at: r.created_at || null
    };
}

function slimUser(u) {
    return {
        login: String(u.login || ''),
        html_url: u.html_url,
        avatar_url: u.avatar_url,
        name: u.name || null,
        bio: u.bio || null,
        looked_up: !!u.looked_up
    };
}

// Renders a friendly empty/error panel into a container. Pass onRetry to show a
// Retry button (use for transient failures, not for genuinely-empty results).
function renderState(container, { icon = 'ℹ️', title = '', detail = '', onRetry = null } = {}) {
    if (!container) return;
    container.innerHTML = '';
    const panel = document.createElement('div');
    panel.className = 'loading-state state-panel';
    panel.innerHTML = `
        <div class="state-icon" aria-hidden="true">${escapeHtml(icon)}</div>
        <p class="state-title">${escapeHtml(title)}</p>
        ${detail ? `<p class="state-detail">${escapeHtml(detail)}</p>` : ''}
    `;
    if (onRetry) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'state-retry';
        btn.textContent = 'Retry';
        btn.addEventListener('click', onRetry);
        panel.appendChild(btn);
    }
    container.appendChild(panel);
}

// Site data/config (ROTATING_WORDS, SHOWCASE_FORKS, HIDE_REPOS, LANGUAGE_ICONS) lives in assets/site-config.js

// ============================================
// SCROLL PROGRESS INDICATOR (throttled)
// ============================================

let scrollTicking = false;
function onScroll() {
    if (!scrollTicking) {
        requestAnimationFrame(() => {
            updateScrollProgress();
            updateActiveNav();
            scrollTicking = false;
        });
        scrollTicking = true;
    }
}

function updateScrollProgress() {
    const winScroll = document.body.scrollTop || document.documentElement.scrollTop;
    const height = document.documentElement.scrollHeight - document.documentElement.clientHeight;
    const scrolled = (winScroll / height);

    const progressBar = document.getElementById('scroll-progress');
    if (progressBar) {
        progressBar.style.transform = `scaleX(${scrolled})`;
    }
}

window.addEventListener('scroll', onScroll, { passive: true });

// ============================================
// UTILITY FUNCTIONS
// ============================================

function shuffleArray(array) {
    const shuffled = [...array];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
}

// ============================================
// SCROLL REVEAL & PARALLAX
// ============================================

const observerOptions = {
    threshold: 0.05,
    rootMargin: '0px 0px -20px 0px'
};

const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
        if (entry.isIntersecting) {
            const delay = entry.target.dataset.stagger || 0;
            setTimeout(() => entry.target.classList.add('visible'), delay);
            observer.unobserve(entry.target);
        }
    });
}, observerOptions);

function observeAnimatedElement(element) {
    if (reducedMotionQuery.matches) {
        element.classList.add('visible');
    } else {
        observer.observe(element);
    }
}

function initScrollAnimations() {
    document.querySelectorAll('.fade-in-up, .fade-in-left, .fade-in-right')
        .forEach(observeAnimatedElement);
}

// Enhanced parallax with multiple layers
// PARALLAX DISABLED FOR PERFORMANCE
// Parallax effects removed to eliminate lag

// ============================================
// THEME TOGGLE (4 CATPPUCCIN FLAVORS)
// ============================================

const THEME_CYCLE = ['frappe', 'macchiato', 'mocha', 'latte'];
const THEME_NAMES = {
    'frappe': '☕ Frappé',
    'macchiato': '🥛 Macchiato',
    'mocha': '🍫 Mocha',
    'latte': '☀️ Latte'
};

const themeToggle = document.getElementById('theme-toggle');
const html = document.documentElement;

let savedTheme = html.getAttribute('data-theme') || 'frappe';
try {
    const storedTheme = localStorage.getItem('theme');
    if (THEME_CYCLE.includes(storedTheme)) savedTheme = storedTheme;
} catch (_) {
    // Keep the theme already applied in <head> when storage is unavailable.
}
html.setAttribute('data-theme', savedTheme);

function applyTheme(themeName) {
    if (!THEME_CYCLE.includes(themeName)) return;
    html.setAttribute('data-theme', themeName);
    try {
        localStorage.setItem('theme', themeName);
    } catch (_) {
        // Fallback for private browsing
    }
    updateTogglePosition();
}

function updateTogglePosition() {
    const currentTheme = html.getAttribute('data-theme') || 'frappe';
    const isLight = currentTheme === 'latte';
    html.style.colorScheme = isLight ? 'light' : 'dark';

    const themeButtons = document.querySelectorAll('.theme-btn');
    themeButtons.forEach(btn => {
        const val = btn.getAttribute('data-theme-val');
        const isActive = val === currentTheme;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
    });
}

updateTogglePosition();

document.querySelectorAll('.theme-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-theme-val');
        if (target) applyTheme(target);
    });
});

// ============================================
// FLOATING NAVIGATION WITH SMOOTH SCROLL
// ============================================

const floatingNav = document.getElementById('floating-nav');
const navItems = document.querySelectorAll('.nav-item');

navItems.forEach(item => {
    item.addEventListener('click', () => {
        const sectionId = item.dataset.section;
        const section = document.getElementById(sectionId);

        if (section) {
            section.scrollIntoView({
                behavior: reducedMotionQuery.matches ? 'auto' : 'smooth',
                block: 'start'
            });
        }
    });
});

function updateActiveNav() {
    const sections = ['hero', 'my-setup', 'featured-projects', 'surprise-section', 'cool-people', 'guestbook'];

    // The lit section is the one under a line 45% down the viewport (not 100px from
    // the top, which kept the previous section lit while the next one filled the screen).
    const scrollPosition = window.scrollY + window.innerHeight * 0.45;

    for (const sectionId of sections) {
        const section = document.getElementById(sectionId);
        if (!section) continue;

        const sectionTop = section.offsetTop;
        const sectionBottom = sectionTop + section.offsetHeight;

        if (scrollPosition >= sectionTop && scrollPosition < sectionBottom) {
            navItems.forEach(item => {
                const isActive = item.dataset.section === sectionId;
                item.classList.toggle('active', isActive);
                if (isActive) {
                    item.setAttribute('aria-current', 'location');
                } else {
                    item.removeAttribute('aria-current');
                }
            });
            break;
        }
    }
}

updateActiveNav();

// ============================================
// ROTATING TEXT ANIMATION
// ============================================

let currentWordIndex = 0;
let currentCharIndex = 0;
let isDeleting = false;
const rotatingTextElement = document.getElementById('rotating-text');
const typingSpeed = 100;
const deletingSpeed = 50;
const pauseTime = 2000;

function typeText() {
    const currentWord = ROTATING_WORDS[currentWordIndex];

    if (isDeleting) {
        rotatingTextElement.textContent = currentWord.substring(0, currentCharIndex - 1);
        currentCharIndex--;

        if (currentCharIndex === 0) {
            isDeleting = false;
            currentWordIndex = (currentWordIndex + 1) % ROTATING_WORDS.length;
            setTimeout(typeText, 180);
            return;
        }
    } else {
        rotatingTextElement.textContent = currentWord.substring(0, currentCharIndex + 1);
        currentCharIndex++;

        if (currentCharIndex === currentWord.length) {
            isDeleting = true;
            setTimeout(typeText, pauseTime);
            return;
        }
    }

    setTimeout(typeText, isDeleting ? deletingSpeed : typingSpeed);
}

if (reducedMotionQuery.matches) {
    rotatingTextElement.textContent = ROTATING_WORDS[0];
} else if (rotatingTextElement.textContent.trim() === ROTATING_WORDS[0]) {
    // The markup already shows the first word (so the line reads right without JS):
    // carry on from there — hold it, then delete — instead of typing it again.
    currentCharIndex = ROTATING_WORDS[0].length;
    isDeleting = true;
    setTimeout(typeText, 1000 + pauseTime);
} else {
    setTimeout(typeText, 1000);
}

// ============================================
// GITHUB API
// ============================================

let myReposCache = null;
let starredReposCache = null;
let followingCache = null;
// True when the people list came from the snapshot, which already carries names and bios.
let followingFromSnapshot = false;

async function fetchMyRepos() {
    if (myReposCache) return myReposCache;

    const snap = await loadSnapshot('repos');
    if (snap) { myReposCache = snap; return snap; }

    const remembered = readLiveCache('repos', LIVE_CACHE_TTL);
    if (remembered) { myReposCache = remembered; return remembered; }

    try {
        const repos = [];
        let page = 1;
        let hasMore = true;

        while (hasMore && page <= 5) {
            const response = await fetch(
                `https://api.github.com/users/${GITHUB_USERNAME}/repos?sort=updated&per_page=100&page=${page}`,
                { headers: { 'Accept': 'application/vnd.github.v3+json' } }
            );

            if (!response.ok) throw new Error(`GitHub API error: ${response.status}`);

            const data = await response.json();
            if (data.length === 0) {
                hasMore = false;
            } else {
                repos.push(...data);
                page++;
            }
        }

        // This endpoint only returns repos owned by the user; fork-filtering
        // happens in loadFeaturedProjects (which honors SHOWCASE_FORKS).
        myReposCache = repos.map(slimRepo);
        writeLiveCache('repos', myReposCache);
        return myReposCache;
    } catch (error) {
        console.error('Error fetching repos:', error);
        const stale = readLiveCache('repos');
        if (!stale) liveFetchFailed.repos = true;
        return stale || [];
    }
}

let starredFirstPageCache = null;

async function fetchStarredFirstPage() {
    if (starredFirstPageCache) return starredFirstPageCache;
    if (starredReposCache) return starredReposCache;

    // The snapshot holds the full starred list, so it also satisfies "Show All Stars".
    const snap = await loadSnapshot('starred');
    if (snap) { starredReposCache = snap; starredFirstPageCache = snap; return snap; }

    const remembered = readLiveCache('starred', LIVE_CACHE_TTL);
    if (remembered) { starredReposCache = remembered; starredFirstPageCache = remembered; return remembered; }
    const rememberedPage = readLiveCache('starred-page1', LIVE_CACHE_TTL);
    if (rememberedPage) { starredFirstPageCache = rememberedPage; return rememberedPage; }

    try {
        const response = await fetch(
            `https://api.github.com/users/${GITHUB_USERNAME}/starred?per_page=100&page=1`,
            { headers: { 'Accept': 'application/vnd.github.v3+json' } }
        );
        if (!response.ok) throw new Error(`GitHub API error: ${response.status}`);
        starredFirstPageCache = (await response.json()).map(slimRepo);
        writeLiveCache('starred-page1', starredFirstPageCache);
        return starredFirstPageCache;
    } catch (error) {
        console.error('Error fetching starred repos:', error);
        const stale = readLiveCache('starred');
        if (stale) { starredReposCache = stale; starredFirstPageCache = stale; return stale; }
        const stalePage = readLiveCache('starred-page1');
        if (stalePage) starredFirstPageCache = stalePage;
        else liveFetchFailed.starred = true;
        return stalePage || [];
    }
}

async function fetchAllStarredRepos() {
    if (starredReposCache) return starredReposCache;

    const snap = await loadSnapshot('starred');
    if (snap) { starredReposCache = snap; starredFirstPageCache = snap; return snap; }

    try {
        const firstPage = await fetchStarredFirstPage();
        if (starredReposCache) return starredReposCache;   // served from this browser's memory of an earlier visit
        if (firstPage.length < 100) {
            starredReposCache = firstPage;
            if (firstPage.length > 0) writeLiveCache('starred', firstPage);
            return starredReposCache;
        }

        const repos = [...firstPage];
        let page = 2;
        let hasMore = true;

        while (hasMore && page <= 20) {
            const response = await fetch(
                `https://api.github.com/users/${GITHUB_USERNAME}/starred?per_page=100&page=${page}`,
                { headers: { 'Accept': 'application/vnd.github.v3+json' } }
            );
            if (!response.ok) throw new Error(`GitHub API error: ${response.status}`);
            const data = await response.json();
            if (data.length === 0) {
                hasMore = false;
            } else {
                repos.push(...data.map(slimRepo));
                page++;
            }
        }

        starredReposCache = repos;
        writeLiveCache('starred', repos);
        return repos;
    } catch (error) {
        console.error('Error fetching starred repos:', error);
        if (!starredFirstPageCache || starredFirstPageCache.length === 0) liveFetchFailed.starred = true;
        return starredFirstPageCache || [];
    }
}

async function fetchFollowing() {
    if (followingCache) return followingCache;

    const snap = await loadSnapshot('following');
    if (snap) { followingFromSnapshot = true; followingCache = shuffleArray(snap); return followingCache; }

    const remembered = readLiveCache('following', LIVE_CACHE_TTL);
    if (remembered) { followingCache = shuffleArray(remembered); return followingCache; }

    try {
        const users = [];
        let page = 1;
        let hasMore = true;

        while (hasMore && page <= 5) {
            const response = await fetch(
                `https://api.github.com/users/${GITHUB_USERNAME}/following?per_page=100&page=${page}`,
                { headers: { 'Accept': 'application/vnd.github.v3+json' } }
            );

            if (!response.ok) throw new Error(`GitHub API error: ${response.status}`);

            const data = await response.json();
            if (data.length === 0) {
                hasMore = false;
            } else {
                users.push(...data);
                page++;
            }
        }

        followingCache = shuffleArray(users.map(slimUser));
        writeLiveCache('following', followingCache);
        return followingCache;
    } catch (error) {
        console.error('Error fetching following:', error);
        const stale = readLiveCache('following');
        if (!stale) liveFetchFailed.following = true;
        return stale ? shuffleArray(stale) : [];
    }
}

function getLanguageIcon(language) {
    if (!language) return LANGUAGE_ICONS['default'];
    return LANGUAGE_ICONS[language] || LANGUAGE_ICONS['default'];
}

/* 
   REMOVED: getRepoImage(repo) 
   We now use language icons instead of random placeholder images.
*/

function formatNumber(num) {
    if (num >= 1000) {
        return (num / 1000).toFixed(1) + 'k';
    }
    return num.toString();
}

function renderRepoName(fullName) {
    if (!fullName.includes('/')) return `<span>${escapeHtml(fullName)}</span>`;
    const [owner, name] = fullName.split('/');
    return `
        <span class="repo-owner">${escapeHtml(owner)}/</span>
        <span class="repo-title">${escapeHtml(name)}</span>
    `;
}
// ============================================
// LOAD FEATURED PROJECTS - FULLY CLICKABLE!
// ============================================

async function loadFeaturedProjects() {
    const container = document.getElementById('featured-projects-grid');
    const section = document.getElementById('featured-projects');

    try {
        const myRepos = await fetchMyRepos();

        if (myRepos.length === 0) {
            if (liveFetchFailed.repos) {
                renderState(container, {
                    icon: '⚠️',
                    title: "Couldn't load projects",
                    detail: 'GitHub is not answering right now. Try again in a little while.',
                    onRetry: () => { liveFetchFailed.repos = false; myReposCache = null; delete snapshotCache.repos; loadFeaturedProjects(); }
                });
            } else {
                renderState(container, { icon: '📦', title: 'No projects to show yet', detail: 'Public repositories will appear here.' });
            }
            return;
        }

        // Hide the profile/website repo, and hide forks unless explicitly
        // featured via SHOWCASE_FORKS (assets/site-config.js). Most forks are
        // throwaway dev/PR forks, so they're excluded by default.
        const showcaseForks = (typeof SHOWCASE_FORKS !== 'undefined' ? SHOWCASE_FORKS : [])
            .map(name => name.toLowerCase());
        const hideRepos = (typeof HIDE_REPOS !== 'undefined' ? HIDE_REPOS : [])
            .map(name => name.toLowerCase());
        const filteredRepos = myRepos.filter(repo => {
            const name = (repo.name || '').toLowerCase();
            if (repo.full_name === 'h0tp-ftw/h0tp-ftw') return false;
            if (hideRepos.includes(name)) return false;
            if (repo.fork && !showcaseForks.includes(name)) return false;
            return true;
        });

        if (filteredRepos.length === 0) {
            renderState(container, { icon: '📦', title: 'No projects to show yet', detail: 'Public repositories will appear here.' });
            return;
        }

        // Bento showcase (assets/showcase.js). If that file didn't load, the
        // classic cards below still render.
        if (window.Showcase && typeof Showcase.renderProjects === 'function') {
            Showcase.renderProjects(container, filteredRepos);
            return;
        }

        // Remove the loading state before rendering repo cards
        const loadingState = container.querySelector('.loading-state');
        if (loadingState) loadingState.remove();

        // Helper to render a chunk of repos
        const renderRepos = (repos, startIndex) => {
            repos.forEach((repo, i) => {
                const index = startIndex + i;
                const description = repo.description || 'No description available';
                const stars = formatNumber(repo.stargazers_count);
                const language = repo.language || 'Code'; // Better fallback
                const iconClass = getLanguageIcon(language);

                // CREATE FULLY CLICKABLE CARD
                const card = document.createElement('a');
                card.href = safeHttpUrl(repo.html_url) || '#';
                card.target = '_blank';
                card.rel = 'noopener';
                card.className = 'project-card clickable-card';
                // Stagger animations based on index in this batch
                card.dataset.stagger = (i % 6) * 80;

                card.innerHTML = `
                    <div class="project-top">
                        <div class="project-top-left">
                            <h3 class="project-name">
                                ${renderRepoName(repo.full_name)}
                            </h3>
                        </div>
                        <div class="project-stats">
                            <span class="stat">⭐ ${stars}</span>
                            <span class="stat">🍴 ${repo.forks_count}</span>
                            <span class="stat"><i class="stat-lang-icon ${iconClass}"></i>${escapeHtml(language)}</span>
                        </div>
                    </div>
                    <div class="project-info">
                        <p class="project-description">${escapeHtml(description)}</p>
                    </div>
                `;

                container.appendChild(card);
                observeAnimatedElement(card);
            });
        };

        const initialLimit = 5;
        const initialRepos = filteredRepos.slice(0, initialLimit);
        const remainingRepos = filteredRepos.slice(initialLimit);

        renderRepos(initialRepos, 0);

        // If there are more repos, add a Load More button
        if (remainingRepos.length > 0) {
            // Check if button container already exists (id: projects-load-more-container)
            let existingBtnContainer = document.getElementById('projects-load-more-container');
            if (existingBtnContainer) existingBtnContainer.remove();

            const btnContainer = document.createElement('div');
            btnContainer.id = 'projects-load-more-container'; // ID for easy removal
            btnContainer.style.width = '100%';
            btnContainer.style.display = 'flex';
            btnContainer.style.justifyContent = 'center';
            btnContainer.style.marginTop = '3rem';

            // Using surprise-btn class for consistent styling with the other button
            btnContainer.innerHTML = `
                <button id="projects-load-more-btn" class="surprise-btn" style="min-width: 200px;">
                    <svg class="btn-svg" width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                         <path d="M7 10l5 5 5-5z"/>
                    </svg>
                    <span>Show All Projects (${filteredRepos.length})</span>
                </button>
            `;

            // Append after the grid
            container.parentNode.appendChild(btnContainer);

            // Event listener
            document.getElementById('projects-load-more-btn').addEventListener('click', function () {
                renderRepos(remainingRepos, initialLimit);
                // Animate removal
                btnContainer.style.opacity = '0';
                setTimeout(() => btnContainer.remove(), 300);
            });
        }

    } catch (error) {
        console.error('Error loading featured projects:', error);
        renderState(container, {
            icon: '⚠️',
            title: "Couldn't load projects",
            detail: 'GitHub may be rate-limited. Try again in a moment.',
            onRetry: () => { myReposCache = null; delete snapshotCache.repos; loadFeaturedProjects(); }
        });
    }
}

// ============================================
// 3 RANDOM STARRED PROJECTS
// ============================================

const surpriseBtn = document.getElementById('surprise-btn');
const surpriseCardsGrid = document.getElementById('surprise-cards-grid');
let starredProjects = [];

async function initializeSurprise() {
    starredProjects = await fetchStarredFirstPage();

    if (starredProjects.length > 0) {
        const initialProjects = getRandomProjects(6);
        display5RandomCards(initialProjects);
        // The snapshot already holds every star, so the count is known up front.
        const starsCountElement = document.getElementById('stars-count');
        if (starsCountElement && starredReposCache) starsCountElement.textContent = String(starredReposCache.length);
    } else {
        renderState(surpriseCardsGrid, { icon: '⭐', title: 'No starred repos to show', detail: 'They may still be loading — check back shortly.' });
    }
}

surpriseBtn.addEventListener('click', () => {
    if (starredProjects.length === 0) return;

    surpriseBtn.classList.add('spinning');
    surpriseBtn.disabled = true;

    setTimeout(() => {
        surpriseBtn.classList.remove('spinning');
        surpriseBtn.disabled = false;
    }, 800);

    const randomProjects = getRandomProjects(6);
    display5RandomCards(randomProjects);
});

let lastSurpriseHand = [];

function getRandomProjects(count) {
    // Prefer repos that weren't in the previous hand, so every shuffle feels new.
    const fresh = starredProjects.filter(repo => !lastSurpriseHand.includes(repo.full_name));
    const pool = fresh.length >= count ? fresh : starredProjects;
    const hand = shuffleArray(pool).slice(0, Math.min(count, pool.length));
    lastSurpriseHand = hand.map(repo => repo.full_name);
    return hand;
}

function display5RandomCards(projects) {
    // Showcase cards + "deal" animation (assets/showcase.js); classic cards otherwise.
    if (window.Showcase && typeof Showcase.deal === 'function') {
        Showcase.deal(surpriseCardsGrid, projects, { origin: surpriseBtn });
        return;
    }

    surpriseCardsGrid.innerHTML = '';

    projects.forEach((repo, index) => {
        const card = document.createElement('a');
        card.href = safeHttpUrl(repo.html_url) || '#';
        card.target = '_blank';
        card.rel = 'noopener';
        card.className = 'project-card clickable-card';
        card.dataset.stagger = index * 80;

        const description = repo.description || 'No description available';
        const stars = formatNumber(repo.stargazers_count);
        const language = repo.language || 'Unknown';
        const ownerLogin = repo.owner ? repo.owner.login : repo.full_name.split('/')[0];
        const ownerAvatar = `https://github.com/${encodeURIComponent(ownerLogin)}.png?size=64`;
        const iconClass = getLanguageIcon(language);

        card.innerHTML = `
            <div class="project-top">
                <div class="project-top-left">
                    <img src="${ownerAvatar}" alt="${escapeHtml(ownerLogin)}" class="project-owner-avatar" loading="lazy" />
                    <h3 class="project-name">
                        ${renderRepoName(repo.full_name)}
                    </h3>
                </div>
                <div class="project-stats">
                    <span class="stat">⭐ ${stars}</span>
                    <span class="stat"><i class="stat-lang-icon ${iconClass}"></i>${escapeHtml(language)}</span>
                </div>
            </div>
            <div class="project-info">
                <p class="project-description">${escapeHtml(description)}</p>
            </div>
        `;

        surpriseCardsGrid.appendChild(card);
        observeAnimatedElement(card);
    });
}

// ============================================
// SHOW ALL STARS TOGGLE
// ============================================

const showAllStarsBtn = document.getElementById('show-all-stars-btn');
const allStarsInline = document.getElementById('all-stars-inline');
let isStarsExpanded = false;

let allStarsLoaded = false;

showAllStarsBtn.addEventListener('click', async () => {
    isStarsExpanded = !isStarsExpanded;
    showAllStarsBtn.setAttribute('aria-expanded', String(isStarsExpanded));
    allStarsInline.setAttribute('aria-hidden', String(!isStarsExpanded));
    allStarsInline.toggleAttribute('inert', !isStarsExpanded);

    if (isStarsExpanded) {
        allStarsInline.classList.remove('collapsed');
        showAllStarsBtn.querySelector('span:nth-of-type(1)').textContent = 'Hide All Stars';

        if (!allStarsLoaded) {
            allStarsLoaded = true;
            await loadAllStars();
            const starsCountElement = document.getElementById('stars-count');
            if (starsCountElement && allStars.length > 0) {
                starsCountElement.textContent = String(allStars.length);
            }
            starredProjects = allStars;
        }
    } else {
        allStarsInline.classList.add('collapsed');
        showAllStarsBtn.querySelector('span:nth-of-type(1)').textContent = 'Show All Stars';
    }
});

// ============================================
// ALL STARRED PROJECTS WITH FILTER
// ============================================

let allStars = [];
let activeStars = [];
let displayedStars = 0;
const STARS_PER_PAGE = 12;
let starsExplorer = null; // set when assets/showcase.js takes over search/filter/paging

async function loadAllStars() {
    allStars = await fetchAllStarredRepos();

    const container = document.getElementById('stars-grid');
    if (allStars.length === 0) {
        if (liveFetchFailed.starred) {
            renderState(container, {
                icon: '⚠️',
                title: "Couldn't load starred repos",
                detail: 'GitHub is not answering right now. Try again in a little while.',
                onRetry: () => {
                    liveFetchFailed.starred = false;
                    starredReposCache = null;
                    starredFirstPageCache = null;
                    delete snapshotCache.starred;
                    loadAllStars();
                    initializeSurprise();
                }
            });
        } else {
            renderState(container, { icon: '⭐', title: 'No starred repos to show', detail: 'They may still be loading — check back shortly.' });
        }
        return;
    }

    if (window.Showcase && typeof Showcase.mountStars === 'function') {
        starsExplorer = Showcase.mountStars({
            repos: allStars,
            grid: container,
            search: document.getElementById('search-stars'),
            select: document.getElementById('language-filter'),
            moreBtn: document.getElementById('load-more')
        });
        return;
    }

    activeStars = allStars;
    const languages = [...new Set(allStars.map(r => r.language).filter(Boolean))].sort();
    const languageFilter = document.getElementById('language-filter');
    languageFilter.replaceChildren(new Option('All Languages', ''));
    languages.forEach(lang => {
        const option = document.createElement('option');
        option.value = lang;
        option.textContent = lang;
        languageFilter.appendChild(option);
    });

    container.innerHTML = '';
    displayMoreStars();
}

function displayMoreStars(filtered = activeStars) {
    if (starsExplorer) return;
    const container = document.getElementById('stars-grid');
    const loadMoreBtn = document.getElementById('load-more');

    if (filtered.length === 0) {
        renderState(container, {
            icon: '🔎',
            title: 'No matching projects',
            detail: 'Try a different search or language filter.'
        });
        loadMoreBtn.style.display = 'none';
        return;
    }

    const toDisplay = filtered.slice(displayedStars, displayedStars + STARS_PER_PAGE);

    toDisplay.forEach((repo) => {
        const card = document.createElement('a');
        card.href = safeHttpUrl(repo.html_url) || '#';
        card.target = '_blank';
        card.rel = 'noopener';
        card.className = 'project-card clickable-card';

        const description = repo.description || 'No description available';
        const stars = formatNumber(repo.stargazers_count);
        const language = repo.language || 'Unknown';
        const ownerLogin = repo.owner ? repo.owner.login : repo.full_name.split('/')[0];
        const ownerAvatar = `https://github.com/${encodeURIComponent(ownerLogin)}.png?size=64`;
        const iconClass = getLanguageIcon(language);

        card.innerHTML = `
            <div class="project-top">
                <div class="project-top-left">
                    <img src="${ownerAvatar}" alt="${escapeHtml(ownerLogin)}" class="project-owner-avatar" loading="lazy" />
                    <h3 class="project-name">
                        ${renderRepoName(repo.full_name)}
                    </h3>
                </div>
                <div class="project-stats">
                    <span class="stat">⭐ ${stars}</span>
                    <span class="stat"><i class="stat-lang-icon ${iconClass}"></i>${escapeHtml(language)}</span>
                </div>
            </div>
            <div class="project-info">
                <p class="project-description">${escapeHtml(description)}</p>
            </div>
        `;

        container.appendChild(card);
        observeAnimatedElement(card);
    });

    displayedStars += toDisplay.length;

    if (displayedStars >= filtered.length) {
        loadMoreBtn.style.display = 'none';
    } else {
        loadMoreBtn.style.display = 'block';
    }
}

const searchInput = document.getElementById('search-stars');
const languageFilter = document.getElementById('language-filter');
const loadMoreBtn = document.getElementById('load-more');

function filterStars() {
    if (starsExplorer) return;
    const searchTerm = searchInput.value.toLowerCase();
    const selectedLang = languageFilter.value;

    activeStars = allStars.filter(repo => {
        const matchesSearch = !searchTerm ||
            repo.name.toLowerCase().includes(searchTerm) ||
            repo.full_name.toLowerCase().includes(searchTerm) ||
            (repo.description && repo.description.toLowerCase().includes(searchTerm));

        const matchesLang = !selectedLang || repo.language === selectedLang;

        return matchesSearch && matchesLang;
    });

    displayedStars = 0;
    document.getElementById('stars-grid').innerHTML = '';
    displayMoreStars(activeStars);
}

searchInput.addEventListener('input', filterStars);
languageFilter.addEventListener('change', filterStars);
loadMoreBtn.addEventListener('click', () => displayMoreStars());

// ============================================
// COOL PEOPLE
// ============================================

async function loadCoolPeople() {
    const container = document.getElementById('people-grid');

    try {
        const following = await fetchFollowing();

        if (following.length === 0) {
            if (liveFetchFailed.following) {
                renderState(container, {
                    icon: '⚠️',
                    title: "Couldn't load people",
                    detail: 'GitHub is not answering right now. Try again in a little while.',
                    onRetry: () => { liveFetchFailed.following = false; followingCache = null; delete snapshotCache.following; loadCoolPeople(); }
                });
            } else {
                renderState(container, { icon: '👤', title: 'Not following anyone yet' });
            }
            return;
        }

        container.innerHTML = '';

        // Roster marquee (assets/showcase.js) scales to more people; classic cards otherwise.
        const useShowcase = window.Showcase && typeof Showcase.renderPeople === 'function';
        const peopleToShow = following.slice(0, 20);
        if (useShowcase) Showcase.renderPeople(container, following.slice(0, 60));

        if (!useShowcase) peopleToShow.forEach((user, index) => {
            const card = document.createElement('a');
            card.className = 'person-card';
            card.href = safeHttpUrl(user.html_url) || '#';
            card.target = '_blank';
            card.rel = 'noopener';
            card.dataset.stagger = (index % 5) * 80;

            card.innerHTML = `
                <div class="person-avatar">
                    <img src="${escapeHtml(safeHttpUrl(user.avatar_url))}" alt="${escapeHtml(`${user.login} avatar`)}" loading="lazy" />
                </div>
                <div class="person-name">${escapeHtml(user.login)}</div>
                <div class="person-bio"></div>
            `;
            // Set bio via textContent so profile data can't inject markup.
            card.querySelector('.person-bio').textContent = user.bio || user.name || user.login;

            container.appendChild(card);
            observeAnimatedElement(card);
        });

        // Snapshot data already carries names and bios (null simply means the person has
        // none), so it never triggers lookups. Only the live-API fallback does, and only
        // for people this browser has not looked up before.
        const needsBio = !followingFromSnapshot && peopleToShow.some(u => !u.bio && !u.name && !u.looked_up);
        if (needsBio) {
            // Lazy-fetch bios once the section scrolls into view
            const section = document.getElementById('cool-people');
            const bioObserver = new IntersectionObserver(async (entries) => {
                if (!entries[0].isIntersecting) return;
                bioObserver.disconnect();

                const cards = container.querySelectorAll('.person-card');
                const batchSize = 5;
                for (let i = 0; i < peopleToShow.length; i += batchSize) {
                    const batch = peopleToShow.slice(i, i + batchSize);
                    const details = await Promise.allSettled(
                        batch.map(u =>
                            (u.bio || u.name || u.looked_up)
                                ? null
                                : fetch(`https://api.github.com/users/${u.login}`, {
                                    headers: { 'Accept': 'application/vnd.github.v3+json' }
                                }).then(r => r.ok ? r.json() : null)
                        )
                    );
                    details.forEach((result, j) => {
                        if (result.status !== 'fulfilled' || !result.value) return;
                        const userData = result.value;
                        const user = batch[j];
                        user.name = userData.name || null;
                        user.bio = userData.bio || null;
                        user.looked_up = true;
                        if (useShowcase) {
                            Showcase.setPersonBio(batch[j].login, userData.name, userData.bio);
                            return;
                        }
                        const card = cards[i + j];
                        if (!card) return;
                        const bioEl = card.querySelector('.person-bio');
                        if (bioEl && (userData.bio || userData.name)) {
                            bioEl.textContent = userData.bio || userData.name;
                        }
                    });
                }
                // Remember what was learned, so the next visit asks GitHub for nothing.
                if (followingCache) writeLiveCache('following', followingCache);
            }, { rootMargin: '200px' });

            if (section) bioObserver.observe(section);
        }
    } catch (error) {
        console.error('Error loading cool people:', error);
        renderState(container, {
            icon: '⚠️',
            title: "Couldn't load people",
            detail: 'GitHub may be rate-limited. Try again shortly.',
            onRetry: () => { followingCache = null; delete snapshotCache.following; loadCoolPeople(); }
        });
    }
}
// ============================================
// MODEL NAMES (setup section + terminal)
// ============================================
// An element marked data-model="<family>" shows a model name; the text written in the
// HTML is its fallback. The daily snapshot job looks the current names up (OpenRouter's
// public model list) and writes them to assets/data/models.json as families.<key>.name;
// this only copies them in. The page itself never asks a third party.

let modelNames = null;   // { family: name } once models.json (or snapshot.js) has loaded

function modelNamesFrom(data) {
    const names = {};
    if (!data || typeof data !== 'object') return names;
    const clean = (v) => (typeof v === 'string' && v.trim().length <= 40 ? v.trim() : '');
    const families = data.families && typeof data.families === 'object' ? data.families : {};
    for (const key of Object.keys(families)) {
        const name = clean(families[key] && families[key].name);
        if (name) names[key] = name;
    }
    // A models.json written before families existed carried just this one name.
    if (!data.families && clean(data.gemini_flash)) names['gemini-flash'] = clean(data.gemini_flash);
    return names;
}

function applyModelNames(root) {
    if (!modelNames) return;
    (root || document).querySelectorAll('[data-model]').forEach((el) => {
        const name = modelNames[el.getAttribute('data-model')];
        if (name && el.textContent !== name) el.textContent = name;
    });
}

// For text built in JS (the terminal): the current name, else the setup chip's own text.
function modelLabel(family, fallback) {
    let name = modelNames && modelNames[family];
    if (!name) {
        const chip = document.querySelector('#my-setup [data-model="' + family + '"]');
        name = (chip && chip.textContent.trim()) || fallback;
    }
    return `<span data-model="${escapeHtml(family)}">${escapeHtml(name)}</span>`;
}

async function updateLatestModels() {
    let data = null;
    try { data = await loadSnapshot('models'); } catch (_) { /* keep the built-in names */ }
    if (!data) return;
    modelNames = modelNamesFrom(data);
    applyModelNames(document);

    // "last checked <date>" under the setup sheet, only when the job has recorded one.
    const checked = document.querySelector('[data-models-checked]');
    const when = typeof data.updated === 'string' ? new Date(data.updated) : null;
    if (checked && when && !isNaN(when)) {
        const time = checked.querySelector('time');
        if (time) {
            time.dateTime = when.toISOString();
            time.textContent = when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
            checked.hidden = false;
        }
    }
}

// ============================================
// INTERACTIVE HERO TERMINAL CLI ENGINE
// ============================================

const terminalState = {
    history: [],
    historyIndex: -1,
    siteStartTime: Date.now()
};

// Extension hook — assets/terminal-plus.js plugs into this. Every member is optional:
// with nothing registered the built-in terminal below behaves exactly as before.
//   exec(raw)            -> true when the extension handled the command
//   onKeydown(e, input)  -> true when the extension handled the key
//   cwd                  -> path shown in echoed prompts (defaults to "~")
// Links built from remote data (GitHub snapshot, Discord presence) may only be http(s):
// anything else (javascript:, data:, …) is dropped before it can reach an href.
function safeHttpUrl(url) {
    const value = String(url == null ? '' : url).trim();
    return /^https?:\/\//i.test(value) ? value : '';
}

const terminalExt = window.HeroTerminal = {
    state: terminalState,
    exec: null,
    onKeydown: null,
    cwd: '~',
    print: (command, resultHtml) => appendTerminalHistory(command, resultHtml),
    scrollToBottom: () => scrollTerminalToBottom()
};

const COMMANDS_LIST = [
    'help',
    'neofetch',
    'whoami',
    'skills',
    'projects',
    'setup',
    'stars',
    'status',
    'theme',
    'discord',
    'spotify',
    'matrix',
    'cat',
    'sudo',
    'echo',
    'date',
    'clear',
    'exit'
];

function initHeroTerminal() {
    const terminalWindow = document.getElementById('terminal-window');
    const terminalBody = document.getElementById('terminal-body');
    const cliInput = document.getElementById('terminal-cli-input');
    const dotRed = document.querySelector('.terminal-dot.red');
    const dotYellow = document.querySelector('.terminal-dot.yellow');
    const dotGreen = document.querySelector('.terminal-dot.green');

    if (!cliInput || !terminalBody) return;

    // Focus input on clicking anywhere in terminal
    if (terminalWindow) {
        terminalWindow.addEventListener('click', (e) => {
            if (window.getSelection().toString().length === 0) {
                cliInput.focus();
            }
        });
    }

    // Window controls easter eggs
    if (dotRed) {
        dotRed.addEventListener('click', (e) => {
            e.stopPropagation();
            appendTerminalHistory('exit', '<span style="color: var(--ctp-red);">Terminal closed. Type anything to restart session.</span>');
            scrollTerminalToBottom();
        });
    }
    if (dotYellow) {
        dotYellow.addEventListener('click', (e) => {
            e.stopPropagation();
            appendTerminalHistory('clear', '');
            document.getElementById('terminal-output').innerHTML = '';
            scrollTerminalToBottom();
        });
    }
    if (dotGreen) {
        dotGreen.addEventListener('click', (e) => {
            e.stopPropagation();
            executeTerminalCommand('neofetch');
            scrollTerminalToBottom();
        });
    }

    cliInput.addEventListener('keydown', (e) => {
        if (terminalExt.onKeydown && terminalExt.onKeydown(e, cliInput)) return;
        if (e.key === 'Enter') {
            e.preventDefault();
            const rawCmd = cliInput.value.trim();
            if (rawCmd) {
                terminalState.history.push(rawCmd);
                terminalState.historyIndex = terminalState.history.length;
                executeTerminalCommand(rawCmd);
            } else {
                appendTerminalHistory('', '');
            }
            cliInput.value = '';
            scrollTerminalToBottom();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (terminalState.history.length > 0) {
                if (terminalState.historyIndex > 0) {
                    terminalState.historyIndex--;
                }
                cliInput.value = terminalState.history[terminalState.historyIndex] || '';
            }
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (terminalState.history.length > 0) {
                if (terminalState.historyIndex < terminalState.history.length - 1) {
                    terminalState.historyIndex++;
                    cliInput.value = terminalState.history[terminalState.historyIndex] || '';
                } else {
                    terminalState.historyIndex = terminalState.history.length;
                    cliInput.value = '';
                }
            }
        } else if (e.key === 'Tab') {
            e.preventDefault();
            handleTabCompletion(cliInput);
        }
    });
}

function handleTabCompletion(inputEl) {
    const currentVal = inputEl.value;
    const parts = currentVal.trimStart().split(' ');

    if (parts.length === 1) {
        const query = parts[0].toLowerCase();
        const matches = COMMANDS_LIST.filter(cmd => cmd.startsWith(query));
        if (matches.length === 1) {
            inputEl.value = matches[0] + ' ';
        } else if (matches.length > 1) {
            appendTerminalHistory(currentVal, `<div style="color: var(--ctp-subtext0); font-size: 0.84rem;">Suggestions: ${matches.join('  ')}</div>`);
            scrollTerminalToBottom();
        }
    } else if (parts.length === 2) {
        const sub = parts[0].toLowerCase();
        const arg = parts[1].toLowerCase();
        if (sub === 'cat') {
            const files = Object.keys(window.TERMINAL_FILES || {});
            const matches = files.filter(f => f.toLowerCase().startsWith(arg));
            if (matches.length === 1) {
                inputEl.value = `cat ${matches[0]}`;
            } else if (matches.length > 1) {
                appendTerminalHistory(currentVal, `<div style="color: var(--ctp-subtext0); font-size: 0.84rem;">Files: ${matches.join('  ')}</div>`);
                scrollTerminalToBottom();
            }
        } else if (sub === 'theme') {
            const themes = THEME_CYCLE;
            const matches = themes.filter(t => t.startsWith(arg));
            if (matches.length === 1) {
                inputEl.value = `theme ${matches[0]}`;
            } else if (matches.length > 1) {
                appendTerminalHistory(currentVal, `<div style="color: var(--ctp-subtext0); font-size: 0.84rem;">Themes: ${matches.join('  ')}</div>`);
                scrollTerminalToBottom();
            }
        }
    }
}

function appendTerminalHistory(command, resultHtml) {
    const output = document.getElementById('terminal-output');
    if (!output) return;

    if (command) {
        const entry = document.createElement('div');
        entry.className = 'terminal-history-entry';
        entry.innerHTML = `<span class="terminal-user">h0tp</span>@<span class="terminal-prompt">portfolio</span>:<span class="terminal-path">${escapeHtml(terminalExt.cwd || '~')}</span>$ <span class="terminal-cmd-text">${escapeHtml(command)}</span>`;
        output.appendChild(entry);
    }

    if (resultHtml) {
        const result = document.createElement('div');
        result.className = 'terminal-cmd-result';
        result.innerHTML = resultHtml;
        output.appendChild(result);
    }
}

function scrollTerminalToBottom() {
    const body = document.getElementById('terminal-body');
    if (body) {
        requestAnimationFrame(() => {
            body.scrollTop = body.scrollHeight;
        });
    }
}

function executeTerminalCommand(raw) {
    if (terminalExt.exec && terminalExt.exec(raw)) return;
    const tokens = raw.trim().split(/\s+/);
    const cmd = tokens[0].toLowerCase();
    const args = tokens.slice(1);

    switch (cmd) {
        case 'help': {
            const helpHtml = `
                <div style="margin-bottom: 0.4rem; color: var(--ctp-peach); font-weight: 600;">Available Commands:</div>
                <div class="terminal-help-table">
                    <div><span class="terminal-cmd-tag">neofetch</span></div><div>Display system stats & portfolio info</div>
                    <div><span class="terminal-cmd-tag">whoami</span></div><div>Display developer bio & background</div>
                    <div><span class="terminal-cmd-tag">skills</span></div><div>List technical capabilities & stack</div>
                    <div><span class="terminal-cmd-tag">projects</span></div><div>List featured open-source repositories</div>
                    <div><span class="terminal-cmd-tag">setup</span></div><div>View development environment tools</div>
                    <div><span class="terminal-cmd-tag">stars</span></div><div>Overview of starred GitHub repositories</div>
                    <div><span class="terminal-cmd-tag">theme &lt;name&gt;</span></div><div>Switch theme (frappe, macchiato, mocha, latte)</div>
                    <div><span class="terminal-cmd-tag">discord</span></div><div>Check live Discord status & activity</div>
                    <div><span class="terminal-cmd-tag">spotify</span></div><div>View currently playing track</div>
                    <div><span class="terminal-cmd-tag">matrix</span></div><div>Enter the matrix rain simulation</div>
                    <div><span class="terminal-cmd-tag">cat &lt;file&gt;</span></div><div>Read file (status.txt, skills.txt, about.md, contact.txt, setup.txt)</div>
                    <div><span class="terminal-cmd-tag">sudo &lt;cmd&gt;</span></div><div>Execute command with elevated privileges</div>
                    <div><span class="terminal-cmd-tag">date</span></div><div>Print current date and time</div>
                    <div><span class="terminal-cmd-tag">clear</span></div><div>Clear terminal output</div>
                </div>
            `;
            appendTerminalHistory(raw, helpHtml);
            break;
        }

        case 'neofetch': {
            const currentTheme = html.getAttribute('data-theme') || 'frappe';
            const uptimeMinutes = Math.floor((Date.now() - terminalState.siteStartTime) / 60000);
            const uptimeSeconds = Math.floor(((Date.now() - terminalState.siteStartTime) % 60000) / 1000);
            const uptimeStr = uptimeMinutes > 0 ? `${uptimeMinutes}m ${uptimeSeconds}s` : `${uptimeSeconds}s`;

            const colors = ['#ca9ee6', '#8caaee', '#81c8be', '#a6d189', '#e5c890', '#ef9f76', '#ea999c', '#f2d5cf'];
            const dotsHtml = colors.map(c => `<span class="neofetch-color-dot" style="background: ${c};"></span>`).join('');

            const neofetchHtml = `
                <div class="terminal-neofetch">
                    <div class="terminal-neofetch-logo">
                        <div class="nyan-anim-box" aria-label="Animated Nyan Cat">
                            <div class="nyan-frame nyan-frame-a">
<span class="nyan-star nyan-s1">★</span>  <span class="nyan-star nyan-s2">✦</span>   <span class="nyan-star nyan-s3">★</span>
<span class="nyan-r1">~-~-~-~-~</span>   <span class="nyan-cat">/\\_/\\</span>
<span class="nyan-r2">~-~-~-~-~</span>  <span class="nyan-face">( o.o)</span><span class="nyan-pop">[::•.::]</span><span class="nyan-tail">~</span>
<span class="nyan-r3">~-~-~-~-~</span>   <span class="nyan-paws">(")_(")</span>
<span class="nyan-r4">~-~-~-~-~</span>
<span class="nyan-r5">~-~-~-~-~</span>
<span class="nyan-r6">~-~-~-~-~</span>
                            </div>
                            <div class="nyan-frame nyan-frame-b">
  <span class="nyan-star nyan-s2">✦</span>   <span class="nyan-star nyan-s3">★</span>   <span class="nyan-star nyan-s1">✦</span>
<span class="nyan-r1">-_-_-_-_-</span>    <span class="nyan-cat">/\\_/\\</span>
<span class="nyan-r2">-_-_-_-_-</span>  <span class="nyan-face">( ^.^)</span><span class="nyan-pop">[::.•::]</span><span class="nyan-tail">^</span>
<span class="nyan-r3">-_-_-_-_-</span>    <span class="nyan-paws">(") (")</span>
<span class="nyan-r4">-_-_-_-_-</span>
<span class="nyan-r5">-_-_-_-_-</span>
<span class="nyan-r6">-_-_-_-_-</span>
                            </div>
                        </div>
                    </div>
                    <div class="terminal-neofetch-info">
                        <div style="font-weight: bold; color: var(--accent); margin-bottom: 0.25rem;">h0tp@portfolio</div>
                        <div><span class="neofetch-key">OS:</span> <span class="neofetch-val">Windows 11 / Ubuntu (WSL2)</span></div>
                        <div><span class="neofetch-key">Host:</span> <span class="neofetch-val">h0tp-ftw.github.io (Static zero-build)</span></div>
                        <div><span class="neofetch-key">Uptime:</span> <span class="neofetch-val">${uptimeStr}</span></div>
                        <div><span class="neofetch-key">Shell:</span> <span class="neofetch-val">zsh 5.9 / Antigravity CLI</span></div>
                        <div><span class="neofetch-key">Theme:</span> <span class="neofetch-val">Catppuccin ${escapeHtml(currentTheme)}</span></div>
                        <div><span class="neofetch-key">AI Stack:</span> <span class="neofetch-val">Antigravity, Claude Code, Codex, ${modelLabel('gemini-flash', 'Gemini')}</span></div>
                        <div><span class="neofetch-key">Flagship:</span> <span class="neofetch-val">Ankimon (66★)</span></div>
                        <div class="neofetch-palette">${dotsHtml}</div>
                    </div>
                </div>
            `;
            appendTerminalHistory(raw, neofetchHtml);
            break;
        }

        case 'whoami':
        case 'bio': {
            const adjective = (typeof ROTATING_WORDS !== 'undefined' && ROTATING_WORDS[currentWordIndex]) ? ROTATING_WORDS[currentWordIndex] : 'passionate';
            appendTerminalHistory(raw, `
                <div style="color: var(--ctp-text);">
                    <strong>h0tp-ftw</strong> — Just another <span style="color: var(--ctp-yellow); font-weight: bold;">${escapeHtml(adjective)}</span> FOSS developer &amp; AI enthusiast.<br>
                    Focusing on autonomous agent systems, full-stack dev tools, computational biology, and cybersecurity.
                </div>
            `);
            break;
        }

        case 'skills': {
            appendTerminalHistory(raw, `
                <div style="line-height: 1.6;">
                    <div>🤖 <strong style="color: var(--ctp-mauve);">Agentic AI & ML/RL:</strong> Autonomous agents, Claude Code, Codex, Antigravity, PyTorch, Prompt Architecture</div>
                    <div>🌐 <strong style="color: var(--ctp-blue);">Full-Stack:</strong> TypeScript, JavaScript, Python, Node.js, Fastify, HTML5, CSS3/Tailwind</div>
                    <div>🧬 <strong style="color: var(--ctp-teal);">Computational Biology:</strong> Bioinformatics tools, genomic sequencing pipelines</div>
                    <div>🔒 <strong style="color: var(--ctp-red);">Cybersecurity:</strong> Security tooling, reverse engineering, defensive hardening</div>
                </div>
            `);
            break;
        }

        case 'projects': {
            const repos = myReposCache || [];
            if (repos.length > 0) {
                const listHtml = repos.slice(0, 6).map(r => `
                    <div style="margin-bottom: 0.35rem;">
                        <a href="${escapeHtml(safeHttpUrl(r.html_url) || '#')}" target="_blank" rel="noopener" style="color: var(--accent); font-weight: 600; text-decoration: underline;">${escapeHtml(r.name)}</a>
                        <span style="color: var(--ctp-yellow); font-size: 0.85rem;">★ ${r.stargazers_count}</span>
                        <span style="color: var(--ctp-subtext0); font-size: 0.85rem;">(${escapeHtml(r.language || 'Code')})</span>
                        <div style="color: var(--ctp-subtext1); font-size: 0.84rem;">${escapeHtml(r.description || 'No description provided.')}</div>
                    </div>
                `).join('');
                appendTerminalHistory(raw, listHtml);
            } else {
                // No snapshot and no API answer: say so rather than quote numbers that may be stale.
                appendTerminalHistory(raw, `
                    <div>Couldn't load the repository list right now.</div>
                    <div style="color: var(--ctp-subtext0); font-size: 0.85rem; margin-top: 0.2rem;">They all live at <a href="https://github.com/h0tp-ftw?tab=repositories" target="_blank" rel="noopener" style="color: var(--accent); text-decoration: underline;">github.com/h0tp-ftw</a>.</div>
                `);
            }
            break;
        }

        case 'setup': {
            appendTerminalHistory(raw, `
                <div style="line-height: 1.6;">
                    <div>💻 <strong>OS:</strong> Windows 11 Pro & Ubuntu (WSL2)</div>
                    <div>⚡ <strong>Editors:</strong> Antigravity, Claude Code, Codex, VS Code</div>
                    <div>🧠 <strong>AI Engines:</strong> ${modelLabel('claude-opus', 'Claude Opus')}, ${modelLabel('gemini-flash', 'Gemini Flash')}, Perplexity</div>
                </div>
            `);
            break;
        }

        case 'stars': {
            const stars = starredReposCache || [];
            const countHtml = stars.length > 0
                ? `<strong style="color: var(--ctp-yellow);">${stars.length} total stars</strong>`
                : `<span style="color: var(--ctp-subtext0);">couldn't load the list right now</span>`;
            appendTerminalHistory(raw, `
                <div>Starred Repositories: ${countHtml}</div>
                <div style="color: var(--ctp-subtext0); font-size: 0.85rem; margin-top: 0.2rem;">Use the "Discover Starred Projects" section or the "Surprise Me!" button below to explore them!</div>
            `);
            break;
        }

        case 'status': {
            const liveHtml = lanyardState.data ? formatDiscordStatusHtml(lanyardState.data) : (window.TERMINAL_FILES ? window.TERMINAL_FILES['status.txt'] : '<span style="color: var(--ctp-mauve);">In Flow</span> 🫡');
            appendTerminalHistory(raw, `
                <div>Live Presence: ${liveHtml}</div>
            `);
            break;
        }

        case 'theme': {
            if (args.length === 0) {
                const curr = html.getAttribute('data-theme') || 'frappe';
                appendTerminalHistory(raw, `Current theme: <strong>${escapeHtml(curr)}</strong>. Available: <code>frappe</code>, <code>macchiato</code>, <code>mocha</code>, <code>latte</code>. Example: <code>theme mocha</code>`);
            } else {
                const target = args[0].toLowerCase();
                if (THEME_CYCLE.includes(target)) {
                    applyTheme(target);
                    appendTerminalHistory(raw, `<span style="color: var(--ctp-green);">Switched theme to <strong>Catppuccin ${escapeHtml(target)}</strong>! 🎨</span>`);
                } else {
                    appendTerminalHistory(raw, `<span style="color: var(--ctp-red);">Unknown theme '${escapeHtml(target)}'. Choose from: ${THEME_CYCLE.join(', ')}</span>`);
                }
            }
            break;
        }

        case 'discord': {
            const d = lanyardState.data;
            const liveHtml = d ? formatDiscordStatusHtml(d) : '<span style="color: var(--ctp-mauve);">In Flow</span> 🫡';
            appendTerminalHistory(raw, `
                <div>Discord: <strong>@h0tp</strong> (ID: ${escapeHtml(DISCORD_USER_ID)})</div>
                <div>Status: ${liveHtml}</div>
                <div style="font-size: 0.84rem; color: var(--ctp-subtext0); margin-top: 0.25rem;">Profile: <a href="https://discordapp.com/users/${escapeHtml(DISCORD_USER_ID)}" target="_blank" rel="noopener" style="color: var(--accent); text-decoration: underline;">discord.com/users/${escapeHtml(DISCORD_USER_ID)}</a></div>
            `);
            break;
        }

        case 'spotify': {
            const d = lanyardState.data;
            if (d && d.listening_to_spotify && d.spotify) {
                const sp = d.spotify;
                const trackUrl = sp.track_id ? `https://open.spotify.com/track/${sp.track_id}` : 'https://spotify.com';
                appendTerminalHistory(raw, `
                    <div>🎵 <a href="${escapeHtml(trackUrl)}" target="_blank" rel="noopener" style="color: var(--ctp-green); font-weight: 600; text-decoration: underline;">${escapeHtml(sp.song)}</a> by <span style="color: var(--ctp-peach);">${escapeHtml(sp.artist)}</span></div>
                    <div style="font-size: 0.84rem; color: var(--ctp-subtext0);">Album: ${escapeHtml(sp.album)}</div>
                `);
            } else {
                appendTerminalHistory(raw, `<div>No track currently playing on Spotify.</div>`);
            }
            break;
        }

        case 'matrix': {
            appendTerminalHistory(raw, `<span style="color: var(--ctp-green);">Initializing Matrix neural stream...</span>`);
            runMatrixEffect();
            break;
        }

        case 'cat': {
            if (args.length === 0) {
                appendTerminalHistory(raw, `<span style="color: var(--ctp-red);">usage: cat &lt;filename&gt;</span>`);
            } else {
                const filename = args[0].toLowerCase();
                const files = window.TERMINAL_FILES || {};
                if (filename in files) {
                    appendTerminalHistory(raw, `<div style="white-space: normal; color: var(--ctp-text);">${files[filename]}</div>`);
                } else {
                    const available = Object.keys(files).join(', ');
                    appendTerminalHistory(raw, `<span style="color: var(--ctp-red);">cat: ${escapeHtml(filename)}: No such file. Available files: ${available}</span>`);
                }
            }
            break;
        }

        case 'sudo': {
            appendTerminalHistory(raw, `
                <div><span style="color: var(--ctp-green);">[sudo] password for guest:</span> ••••••••</div>
                <div style="margin-top: 0.25rem; color: var(--ctp-peach); font-weight: 600;">Permission Granted! 🚀 Let's build something awesome together.</div>
                <div style="color: var(--ctp-subtext0); font-size: 0.84rem;">Feel free to reach out on Discord (@h0tp) or GitHub!</div>
            `);
            break;
        }

        case 'echo': {
            appendTerminalHistory(raw, `<div>${escapeHtml(args.join(' '))}</div>`);
            break;
        }

        case 'date': {
            appendTerminalHistory(raw, `<div>${escapeHtml(new Date().toString())}</div>`);
            break;
        }

        case 'clear': {
            const output = document.getElementById('terminal-output');
            if (output) output.innerHTML = '';
            break;
        }

        case 'exit': {
            appendTerminalHistory(raw, `<div>Use <code>clear</code> to reset terminal or scroll to explore projects! 🚀</div>`);
            break;
        }

        default: {
            appendTerminalHistory(raw, `<span style="color: var(--ctp-red);">command not found: ${escapeHtml(cmd)}. Type <code>help</code> for available commands.</span>`);
            break;
        }
    }
}

function runMatrixEffect() {
    const canvas = document.getElementById('terminal-matrix-canvas');
    if (!canvas) return;

    canvas.style.display = 'block';
    const ctx = canvas.getContext('2d');
    canvas.width = canvas.offsetWidth || 600;
    canvas.height = canvas.offsetHeight || 300;

    const chars = '0123456789ABCDEFｦｱｳｴｵｶｷｹｺｻｼｽｾｿﾀﾂﾃﾅﾆﾇﾈﾊﾋﾎﾏﾐﾑﾒﾓﾔﾕﾗﾘﾜ';
    const fontSize = 14;
    const columns = Math.floor(canvas.width / fontSize);
    const drops = new Array(columns).fill(1);

    let frames = 0;
    const interval = setInterval(() => {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.fillStyle = '#a6d189';
        ctx.font = `${fontSize}px monospace`;

        for (let i = 0; i < drops.length; i++) {
            const text = chars[Math.floor(Math.random() * chars.length)];
            ctx.fillText(text, i * fontSize, drops[i] * fontSize);

            if (drops[i] * fontSize > canvas.height && Math.random() > 0.975) {
                drops[i] = 0;
            }
            drops[i]++;
        }

        frames++;
        if (frames > 140) {
            clearInterval(interval);
            canvas.style.display = 'none';
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            appendTerminalHistory('', `<span style="color: var(--ctp-green);">[Matrix simulation complete]</span>`);
            scrollTerminalToBottom();
        }
    }, 33);
}

// ============================================
// LANYARD DISCORD PRESENCE & SPOTIFY TELEMETRY
// ============================================

let lanyardState = {
    data: null,
    ws: null,
    heartbeatTimer: null
};

function initLanyardPresence(userId = typeof DISCORD_USER_ID !== 'undefined' ? DISCORD_USER_ID : '445586026451173377') {
    if (!userId) return;

    // Reconnects back off (30s, 1m, 2m, 4m, then every 5m) and wait while the tab is hidden,
    // so an offline or blocked visitor is not pinged forever.
    const RETRY_FIRST = 30000;
    const RETRY_MAX = 300000;
    let retryDelay = RETRY_FIRST;
    let retryTimer = null;
    let retryWhenVisible = false;

    function scheduleReconnect() {
        if (retryTimer) return;
        const wait = retryDelay;
        retryDelay = Math.min(retryDelay * 2, RETRY_MAX);
        retryTimer = setTimeout(() => {
            retryTimer = null;
            if (document.hidden) { retryWhenVisible = true; return; }
            connectWS();
        }, wait);
    }

    document.addEventListener('visibilitychange', () => {
        if (document.hidden || !retryWhenVisible) return;
        retryWhenVisible = false;
        connectWS();
    });

    function connectWS() {
        try {
            const ws = new WebSocket('wss://api.lanyard.rest/socket');
            lanyardState.ws = ws;

            ws.onmessage = (event) => {
                try {
                    const message = JSON.parse(event.data);
                    const { op, t, d } = message;

                    if (op === 1) {
                        const interval = d.heartbeat_interval;
                        if (lanyardState.heartbeatTimer) clearInterval(lanyardState.heartbeatTimer);
                        lanyardState.heartbeatTimer = setInterval(() => {
                            if (ws.readyState === WebSocket.OPEN) {
                                ws.send(JSON.stringify({ op: 3 }));
                            }
                        }, interval);

                        ws.send(JSON.stringify({
                            op: 2,
                            d: { subscribe_to_id: userId }
                        }));
                    } else if (op === 0) {
                        if (t === 'INIT_STATE' || t === 'PRESENCE_UPDATE') {
                            retryDelay = RETRY_FIRST;       // the line works: next outage starts from the short wait again
                            lanyardState.data = d;
                            updateLanyardUI(d);
                        }
                    }
                } catch (err) {
                    console.warn('[Lanyard] Parse error:', err);
                }
            };

            ws.onerror = () => {
                if (!document.hidden) fallbackLanyardREST(userId);
            };

            ws.onclose = () => {
                if (lanyardState.heartbeatTimer) clearInterval(lanyardState.heartbeatTimer);
                if (lanyardState.ws === ws) lanyardState.ws = null;
                scheduleReconnect();
            };
        } catch (_) {
            if (!document.hidden) fallbackLanyardREST(userId);
            scheduleReconnect();
        }
    }

    async function fallbackLanyardREST(id) {
        try {
            const res = await fetch(`https://api.lanyard.rest/v1/users/${id}`);
            if (!res.ok) return;
            const json = await res.json();
            if (json.success && json.data) {
                lanyardState.data = json.data;
                updateLanyardUI(json.data);
            }
        } catch (_) {}
    }

    connectWS();
}

function getDiscordAssetUrl(appId, assetKey) {
    if (!assetKey) return '';
    if (assetKey.startsWith('http://') || assetKey.startsWith('https://')) return assetKey;
    if (assetKey.startsWith('mp:external/')) {
        return 'https://media.discordapp.net/external/' + assetKey.substring('mp:external/'.length);
    }
    if (assetKey.startsWith('mp:')) {
        return 'https://media.discordapp.net/' + assetKey.substring('mp:'.length);
    }
    if (appId) {
        return `https://cdn.discordapp.com/app-assets/${appId}/${assetKey}.png`;
    }
    return '';
}

function getDiscordEmojiUrl(emoji) {
    if (!emoji) return null;
    if (emoji.id) {
        return `https://cdn.discordapp.com/emojis/${emoji.id}.${emoji.animated ? 'gif' : 'webp'}?size=48&quality=lossless`;
    }
    return null;
}

function formatDiscordStatusHtml(data) {
    if (!data) return '<span style="color: var(--ctp-subtext0);">Offline</span>';
    const status = data.discord_status || 'offline';
    if (status === 'offline') return '<span style="color: var(--ctp-subtext0);">Offline</span>';

    const activities = data.activities || [];

    // 1. Music (Spotify)
    if (data.listening_to_spotify && data.spotify) {
        const sp = data.spotify;
        const trackUrl = sp.track_id ? `https://open.spotify.com/track/${sp.track_id}` : 'https://spotify.com';
        const eqHtml = `<span class="cli-equalizer" aria-hidden="true"><span class="cli-bar"></span><span class="cli-bar"></span><span class="cli-bar"></span><span class="cli-bar"></span></span>`;
        return `${eqHtml}🎵 <a href="${escapeHtml(trackUrl)}" target="_blank" rel="noopener" style="color: var(--ctp-green); text-decoration: underline; font-weight: 600;">${escapeHtml(sp.song || 'Music')}</a> by <span style="color: var(--ctp-peach);">${escapeHtml(sp.artist || '')}</span> <span style="color: var(--ctp-subtext0);">(Spotify)</span>`;
    }

    // 2. Music (YouTube Music / other rich media)
    const mediaAct = activities.find(a => a.type === 2 || (a.name && /music/i.test(a.name)));
    if (mediaAct) {
        const title = mediaAct.details || mediaAct.state || 'Music';
        const artist = mediaAct.state && mediaAct.details ? mediaAct.state : '';
        const targetUrl = safeHttpUrl(mediaAct.details_url) || safeHttpUrl(mediaAct.state_url) || 'https://music.youtube.com';
        const sourceName = mediaAct.name || 'YouTube Music';
        const eqHtml = `<span class="cli-equalizer" aria-hidden="true"><span class="cli-bar"></span><span class="cli-bar"></span><span class="cli-bar"></span><span class="cli-bar"></span></span>`;
        return `${eqHtml}🎵 <a href="${escapeHtml(targetUrl)}" target="_blank" rel="noopener" style="color: var(--accent); text-decoration: underline; font-weight: 600;">${escapeHtml(title)}</a>${artist ? ` by <span style="color: var(--ctp-peach);">${escapeHtml(artist)}</span>` : ''} <span style="color: var(--ctp-subtext0);">(${escapeHtml(sourceName)})</span>`;
    }

    // 3. Streaming (Type 1)
    const streamAct = activities.find(a => a.type === 1);
    if (streamAct) {
        const streamName = escapeHtml(streamAct.name);
        const streamDetails = streamAct.details ? ` · <span style="color: var(--ctp-subtext0);">${escapeHtml(streamAct.details)}</span>` : '';
        const streamUrl = safeHttpUrl(streamAct.url);
        const streamLink = streamUrl
            ? `<a href="${escapeHtml(streamUrl)}" target="_blank" rel="noopener" style="color: var(--ctp-red); text-decoration: underline; font-weight: 600;">${streamName}</a>`
            : `<strong style="color: var(--ctp-red);">${streamName}</strong>`;
        const streamBadge = `<span class="cli-game-badge" aria-hidden="true"><span class="cli-stream-dot"></span></span>`;
        return `${streamBadge}🔴 Streaming ${streamLink}${streamDetails}`;
    }

    // 4. Watching (Type 3)
    const watchAct = activities.find(a => a.type === 3);
    if (watchAct) {
        const watchDetails = [watchAct.details, watchAct.state].filter(Boolean).map(escapeHtml).join(' · ');
        const detailsStr = watchDetails ? ` · <span style="color: var(--ctp-subtext0);">${watchDetails}</span>` : '';
        return `📺 Watching <strong style="color: var(--ctp-lavender);">${escapeHtml(watchAct.name)}</strong>${detailsStr}`;
    }

    // 5. Competing (Type 5)
    const compAct = activities.find(a => a.type === 5);
    if (compAct) {
        const compDetails = [compAct.details, compAct.state].filter(Boolean).map(escapeHtml).join(' · ');
        const detailsStr = compDetails ? ` · <span style="color: var(--ctp-subtext0);">${compDetails}</span>` : '';
        return `🏆 Competing in <strong style="color: var(--ctp-yellow);">${escapeHtml(compAct.name)}</strong>${detailsStr}`;
    }

    // 6. Games vs. Development / Apps (Type 0)
    const appAct = activities.find(a => a.type === 0 && a.name);
    if (appAct) {
        const name = appAct.name;
        const isDevTool = /code|studio|vim|intellij|pycharm|cursor|zed|xcode|sublime|antigravity|terminal|iterm|warp|fleet/i.test(name);
        const extraParts = [appAct.details, appAct.state].filter(Boolean).map(escapeHtml);
        const detailsStr = extraParts.length ? ` · <span style="color: var(--ctp-subtext0);">${extraParts.join(' · ')}</span>` : '';

        if (isDevTool) {
            const devBadge = `<span class="cli-game-badge" aria-hidden="true"><span class="cli-game-dot" style="background: var(--ctp-blue); box-shadow: 0 0 6px var(--ctp-blue);"></span></span>`;
            return `${devBadge}💻 <strong style="color: var(--ctp-blue);">${escapeHtml(name)}</strong>${detailsStr}`;
        } else {
            // Gaming!
            const gameBadge = `<span class="cli-game-badge" aria-hidden="true"><span class="cli-game-dot"></span></span>`;
            return `${gameBadge}🎮 Playing <strong style="color: var(--ctp-green);">${escapeHtml(name)}</strong>${detailsStr}`;
        }
    }

    // 7. Custom Status (Type 4)
    const custom = activities.find(a => a.type === 4);
    if (custom) {
        const customEmojiImgUrl = custom.emoji ? getDiscordEmojiUrl(custom.emoji) : null;
        let emojiHtml = '';
        if (customEmojiImgUrl) {
            emojiHtml = `<img src="${escapeHtml(customEmojiImgUrl)}" alt="emote" style="width: 18px; height: 18px; vertical-align: middle; margin-right: 4px;" />`;
        } else if (custom.emoji && custom.emoji.name) {
            emojiHtml = `${escapeHtml(custom.emoji.name)} `;
        }
        const text = custom.state ? `<span style="color: var(--ctp-peach);">${escapeHtml(custom.state)}</span>` : '';
        const combined = `${emojiHtml}${text}`.trim();
        if (combined) return combined;
    }

    return 'Online 🫡';
}



function updateLanyardUI(data) {
    if (!data) return;

    const terminalLiveStatus = document.getElementById('terminal-live-status');
    const liveStatusHtml = formatDiscordStatusHtml(data);

    if (terminalLiveStatus) {
        terminalLiveStatus.innerHTML = liveStatusHtml;
    }
    if (window.TERMINAL_FILES) {
        window.TERMINAL_FILES['status.txt'] = liveStatusHtml;
    }
}

// ============================================
// INITIALIZE EVERYTHING!
// ============================================

async function init() {
    console.log('🚀 Initializing portfolio...');

    try {
        initScrollAnimations();
        initHeroTerminal();
        initLanyardPresence();
        initClawdMascot();

        await Promise.allSettled([
            loadFeaturedProjects(),
            initializeSurprise(),
            loadCoolPeople(),
            updateLatestModels()
        ]);

        console.log('✅ Site fully loaded');
    } catch (error) {
        console.error('❌ Error during initialization:', error);
    }
}

// Clawd pixel mascot dynamic animations (Idle / Jump)
function initClawdMascot() {
    const clawd = document.getElementById('clawd-mascot');
    if (!clawd) return;

    const link = clawd.closest('.clawd-mascot-link') || clawd.parentElement;
    const idleSrc = 'assets/clawd-idle.gif?v=20261127a';
    const jumpSrc = 'assets/clawd-jump.gif?v=20261127a';

    // Preload animation states into browser cache
    [idleSrc, jumpSrc].forEach(src => {
        const img = new Image();
        img.src = src;
    });

    let lastJumpTime = 0;

    window.triggerClawdJump = function(force = false) {
        const now = Date.now();
        if (!force && (clawd.dataset.jumping || (now - lastJumpTime < 2500))) return;

        lastJumpTime = now;
        clawd.dataset.jumping = 'true';
        clawd.src = jumpSrc;
        clawd.classList.add('clawd-jumping');

        setTimeout(() => {
            delete clawd.dataset.jumping;
            const isHovered = link?.matches(':hover') || clawd.matches(':hover');
            if (!isHovered) {
                clawd.classList.remove('clawd-jumping');
                clawd.src = idleSrc;
            } else {
                clawd.src = jumpSrc;
            }
        }, 850);
    };

    // assets/pets.js takes Clawd over (sprite canvas) once it has loaded; until then,
    // or if it never loads, the GIF behaviour below is the fallback.
    const petsLive = () => !!link && link.classList.contains('pets-live');

    if (link) {
        link.addEventListener('mouseenter', () => {
            if (petsLive()) return;
            clawd.src = jumpSrc;
        });

        link.addEventListener('mouseleave', () => {
            if (petsLive()) return;
            if (!clawd.dataset.jumping) {
                clawd.classList.remove('clawd-jumping');
                clawd.src = idleSrc;
            }
        });

        link.addEventListener('click', () => {
            window.triggerClawdJump(true);
        });
    }
}









if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}


// ============================================
// COOL VISUAL EFFECTS (TILT & PARTICLE TRAIL)
// ============================================

// The VanillaTilt class lives in assets/vanilla-tilt.js (loaded before this file).

// Initialize tilt effects — skip on touch devices for performance
function initCoolFeatures() {
    const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (isTouchDevice || reducedMotionQuery.matches) return;

    const tiltElements = document.querySelectorAll('.project-card, .profile-image');
    tiltElements.forEach(el => {
        new VanillaTilt(el, {
            max: 5,
            speed: 400,
            glare: true,
            "max-glare": 0.2,
            scale: 1.02
        });
    });

    const tiltObserver = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
            mutation.addedNodes.forEach((node) => {
                if (node.nodeType === 1 && node.classList.contains('project-card')) {
                    new VanillaTilt(node, {
                        max: 5,
                        speed: 400,
                        glare: true,
                        "max-glare": 0.2,
                        scale: 1.02
                    });
                }
            });
        });
    });

    ['featured-projects-grid', 'stars-grid', 'surprise-cards-grid'].forEach(id => {
        const el = document.getElementById(id);
        if (el) tiltObserver.observe(el, { childList: true });
    });
}

initCoolFeatures();

