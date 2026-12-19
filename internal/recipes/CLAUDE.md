# internal/recipes

- `internal/recipes/` — **recipes**, the saved ways to start an agent
  (`recipes.json`, `GET/PUT /api/recipes`, the list replaced whole like
  quick's): `Recipe{ID, Name, Agent, Model, Args, Prompt, Dir, Machine}`,
  a folder and its machine only when the recipe belongs to one; `Check`
  (tested) refuses what the create routes would — no name, an agent
  the core does not know (`sessions.KnownAgent`), arguments `SplitArgs`
  cannot read, a model for a kind without a model flag (`StartArgs`),
  extras on a plain shell, a machine without a folder; `CheckStart(agent,
  model, args, prompt)` is the part a scene's step is checked with too.
  The page:
  `features/recipes/` — `api.ts`, `recipes.ts` (pure, tested: `draftOf`
  a recipe as the Options fold's `Draft`, `recipeOf` the way back with
  only what says something, `startRequest` what the create route takes,
  `recipeWords` "Claude Code · Opus · --permission-mode plan · Review
  the diff… · only in app", `folderFor` / `machineFor` — the recipe's
  own folder and machine, else the folder it was started in last (pref
  `recipe.dir:<id>`), else the one at hand — `pickFirst` on the recipe
  last used in a folder (pref `recipe.last:<machine>|<dir>`),
  `firstWords`), `RecipeMark` (the agent's logo, the terminal for a
  shell), `RecipesDialog.tsx` (dialog kind `recipes`: the list, a row's
  form — name, agent, model, arguments, first prompt, an optional folder
  and its machine — saved whole; opened on its own from the palette's
  "Recipes…" or nested in a "make something" dialog with `initial`, a
  new row to name) and `StartFromRecipeDialog.tsx` (dialog kind
  `start-recipe`, the palette's "New agent from recipe…" and the sidebar
  head's "Agent from recipe…": a recipe, the machine, the folder — a
  known workspace or a path typed by hand — Start → `POST /api/sessions`
  with the recipe's agent, model, args and prompt, the new pane
  selected, both prefs written). `StartOptionsFields` in
  `features/roster/dialogs.tsx` has a Recipe pick above the fold that
  fills the agent and its options (`useStart.applyRecipe`) and, at the
  fold's end, "Save as recipe…" (the manager with the fields as a new
  row) and "Manage recipes…"; the schedule editor's agent kind has the
  same pick, filling agent, model, arguments and prompt (shell recipes
  left out: a schedule starts no shell).
