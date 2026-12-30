# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated: a lightweight TypeScript web application with local-first persistence and an optional realtime backend configuration, so ordinary use does not require paid infrastructure.

## Users

Friends sharing everyday group costs, often on mobile while out together. A host can record expenses for a whole group even when other participants do not use the app.

## Product Purpose

Nodi helps groups record shared expenses and settle what they owe with fewer transfers. Success means people can join quickly, record an expense with little effort, and follow a clear settlement plan.

## Positioning

A QR-first, private group expense tool that computes a low-transfer settlement plan and remains useful when only one participant uses the app.

## Operating Context

Groups create or join a lobby, invite others with a link or QR, record expenses, and settle balances. Mobile web and Vietnamese users with VND as the default currency are primary contexts.

## Capabilities and Constraints

The product brief requires guest identities without visible login, dynamic and placeholder members, optional host-approved placeholder claims, expense editing, lobby state management, realtime updates, settlement and payment QR flows, lobby history, and settings. Use secure random invitation credentials; short room codes must not grant privileged access. Data and state transitions must be validated. Anonymous abuse and resource creation need reasonable protections. No mandatory paid services. Hosted backend credentials and production deployment target are undecided and must not be fabricated.

## Product Principles

- Minimize transfers and human interactions.
- Make the common expense flow fast and understandable.
- Keep identity and invitation permissions separate.
- Preserve financial history when membership changes.
- Be useful offline or for single-operator groups where practical.

## Accessibility & Inclusion

Use accessible contrast, keyboard operation, visible focus, comfortable touch targets, reduced-motion support, and clear status communication that does not rely only on color.
