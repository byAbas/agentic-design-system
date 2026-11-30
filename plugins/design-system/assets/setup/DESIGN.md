---
# The design system's rules. Every value lives in the design tokens `imports:` names (W3C Design
# Tokens), never here. `components:` names, by token id, the roles each component reads. Each key
# starts with its component's file name in kebab-case (Button.tsx → button-*; a route file takes its
# folder, about/page.tsx → about-page), so every component file that reads roles has a key.
version: alpha
name: <Product name>
description: <One sentence on the product's visual character. The rules and their reasons; the values are the design tokens it imports.>
imports: ./design-system/tokens/design.resolver.json
components: {}
---

# <Product name>: Design System

## Overview

<!-- The product's visual character in a paragraph. State the two sources of truth: the token files hold every value, this document holds the rules and holds no values. -->

### Reading the tokens

<!-- Where a token id is found: the resolver `imports:` names, its sets (always applied) and its modifier (the contexts, and which is the default). How an id reaches code: `colors.surface` is `bg-surface` and `var(--color-surface)`, `typography.body-md` is `text-body-md` (the whole style). The palette has no class. -->

## Colors

<!-- The palette: its generator and seeds (recorded in the tokens), and its scale anatomy. Each role's definition, what it is and when it is used, is its `$description` in the tokens: cite the role by id, do not restate it. Pairing rules: which text and icon roles sit on which surfaces, with the contrast each pair meets in every context. Interaction states: which roles are derived and by which rule. Contexts: what changes between them and what stays. -->

## Typography

<!-- Each text style's use is its `$description` in the tokens. Here the rules: a style is one unit; the documented borrows, if any. -->

## Layout

<!-- Spacing, breakpoints and containers: when each is used is its `$description`. Here the rules that span them: the grid, the gaps that go together. -->

## Elevation & Depth

<!-- Shadows: which surfaces carry them and why. Each shadow's definition is its `$description`. -->

## Shapes

<!-- Radii: the rule behind them. Which component takes each is the contract; each radius's definition is its `$description`. -->

## Components

<!-- The app-level descriptions only: what applies to every page, and the primitives many components share (a button, a link). Every other component is one line here with the path to its description, `<Name>.design.md` in its own folder, which says what the component is and why it reads the roles it reads. Keep this document short. Add a component to the front matter, and its line here, before its code. Its `backgroundColor`, `textColor` and `typography` are the pair the contrast check measures in every context; a variant (`button-primary-hover`) states only what changes. -->

## Do's and Don'ts

<!-- The rules a reviewer checks: code reads roles, never the palette; a missing value becomes a token; no opacity or arbitrary values on roles; generated outputs are rebuilt, never edited. -->
