import { Routes } from '@angular/router';
import { adminGuard } from './core/auth/admin.guard';
import { authGuard } from './core/auth/auth.guard';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./features/login/login').then((m) => m.LoginPage),
  },
  {
    path: '',
    loadComponent: () => import('./layout/shell').then((m) => m.ShellComponent),
    canMatch: [authGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'campaigns' },
      {
        path: 'campaigns',
        loadComponent: () => import('./features/campaigns/campaigns').then((m) => m.CampaignsPage),
      },
      {
        path: 'campaigns/:id',
        loadComponent: () =>
          import('./features/campaigns/campaign-detail-page').then((m) => m.CampaignDetailPage),
      },
      {
        path: 'users',
        loadComponent: () => import('./features/users/users').then((m) => m.UsersPage),
      },
      {
        path: 'users/:id',
        loadComponent: () =>
          import('./features/users/user-detail-page').then((m) => m.UserDetailPage),
      },
      {
        path: 'terminals',
        loadComponent: () =>
          import('./features/terminals/terminals-list').then((m) => m.TerminalsListPage),
      },
      {
        path: 'terminals/:id',
        loadComponent: () =>
          import('./features/terminals/terminal-detail').then((m) => m.TerminalDetailPage),
      },
      // Quest authoring shows drafts the API only ships to an admin.
      {
        path: 'quests',
        canMatch: [adminGuard],
        loadComponent: () =>
          import('./features/quests/quests-list').then((m) => m.QuestsListPage),
      },
      {
        path: 'quests/:questId',
        canMatch: [adminGuard],
        loadComponent: () =>
          import('./features/quests/quest-detail').then((m) => m.QuestDetailPage),
      },
      // The codex list carries master-only secrets and every hidden entry.
      {
        path: 'codex',
        canMatch: [adminGuard],
        loadComponent: () => import('./features/codex/codex-list').then((m) => m.CodexListPage),
      },
      // Authoring the map exposes non-public places, which the API only ships to
      // an admin — so the screen is admin-only for the same reason the catalogs are.
      {
        path: 'campaign-map',
        canMatch: [adminGuard],
        loadComponent: () =>
          import('./features/campaign-map/campaign-map-page').then((m) => m.CampaignMapPage),
      },
      // LLM keys, budgets and usage: every endpoint behind this page is admin-only.
      {
        path: 'ai',
        canMatch: [adminGuard],
        loadComponent: () => import('./features/ai/ai-page').then((m) => m.AiPage),
      },
      // Game-data catalogs are admin-only: the API rejects a non-admin PATCH with 403.
      {
        path: 'skills-catalog',
        canMatch: [adminGuard],
        loadComponent: () =>
          import('./features/skills-catalog/skills-catalog-page').then((m) => m.SkillsCatalogPage),
      },
      {
        path: 'conditions-catalog',
        canMatch: [adminGuard],
        loadComponent: () =>
          import('./features/conditions-catalog/conditions-catalog-page').then(
            (m) => m.ConditionsCatalogPage,
          ),
      },
      {
        path: 'species-catalog',
        canMatch: [adminGuard],
        loadComponent: () =>
          import('./features/species-catalog/species-catalog-page').then(
            (m) => m.SpeciesCatalogPage,
          ),
      },
      {
        path: 'equipment-catalog',
        canMatch: [adminGuard],
        loadComponent: () =>
          import('./features/equipment-catalog/equipment-catalog-page').then(
            (m) => m.EquipmentCatalogPage,
          ),
      },
      {
        path: 'tag-catalog',
        canMatch: [adminGuard],
        loadComponent: () =>
          import('./features/tag-catalog/tag-catalog-page').then((m) => m.TagCatalogPage),
      },
      {
        path: 'talents-catalog',
        canMatch: [adminGuard],
        loadComponent: () =>
          import('./features/talents-catalog/talents-catalog-page').then(
            (m) => m.TalentsCatalogPage,
          ),
      },
    ],
  },
  { path: '**', redirectTo: 'login' },
];
