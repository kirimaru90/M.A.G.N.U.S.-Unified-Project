# LLM Authoring Guides

Instructions for an LLM that writes M.A.G.N.U.S. game content as files you can import. Give
the model the guide for the content you need, along with your brief.

| To create | Give the LLM | Import it from |
|---|---|---|
| Codex entries | [codex-import-authoring-guide.md](./codex-import-authoring-guide.md) | CMS → Codex → **Importa** |
| Map places | [location-import-authoring-guide.md](./location-import-authoring-guide.md) | CMS → Campaign map → import |
| A terminal | [terminal-authoring-guide.md](./terminal-authoring-guide.md) | CMS → Terminals → import |

[terminal-schema-reference.md](./terminal-schema-reference.md) is the fuller reference for the
terminal content schema and visual style. Add it when a terminal needs advanced state, logic,
or engine details.

For a sample terminal, see
[terminale_emporio_rugginoso.json](../terminale_emporio_rugginoso.json).

## Maintaining the guides

Each guide describes what its importer actually does. When you change an importer or a content
schema, update the matching guide in the same change.

| Guide | Check against |
|---|---|
| Codex | `apps/api/api/src/codex/codex-import.ts` |
| Map places | `apps/cms/src/app/features/campaign-map/place-import.ts` |
| Terminals | `apps/cms/src/app/domain/terminal-schema.ts` |

Add new guides to this folder and to the tables above.
