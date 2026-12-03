# Logging

This document lists every log record the framework writes itself, so that whoever reads a service's logs can tell what a record means.
See [`setLogger()`](api.md#setloggerlogger) for how to set the logger the records go to, and [`sr.core.log`](api.md#srcorelog) for the logger modules use.

## Record format

Each record is a single object passed to one of the logger's methods, so its level is the method it was written with.
Every record has a `message`, the text in the tables below.
A record that reports an error has it under `error` as a plain object, `{ code, message, stack }`, or `{ value }` when what was thrown is not an `Error`, so any logger records it as it is.

`trace` and `debug` records describe what the framework is doing step by step. Most loggers drop them unless their level is lowered - see [Loading](modules.md#loading).

## Log catalogue

The module is the core module that writes the record, named as in [Names](modules.md#names).
The loader is the code that loads and starts the modules, and is not a module itself.

| Message | Level | Module | When | Other fields |
| --- | --- | --- | --- | --- |
| `imported modules` | `debug` | loader | A modules directory has been imported | `file.path` (the directory) |
| `running hook` | `trace` | loader | A module's start-up hook starts | `file.path`, `labels.name` (the module), `labels.hook` |
| `hook is still running` | `warn` | loader | A hook has run longer than `hookWarningTimeout`, 10 seconds by default | `file.path`, `labels.name`, `labels.hook` |
| `hook failed` | `error` | loader | A start-up hook throws or rejects. `load()` then rejects | `error`, `file.path`, `labels.name`, `labels.hook` |
| `start-up timed out` | `error` | loader | Start-up takes longer than `startTimeout`, 30 seconds by default | `hooks`, the hooks still running |
| `start-up failed during shutdown` | `error` | loader | The `afterBind` function throws or rejects, or start-up times out while it runs, during a shutdown that ends the process | `error` |
| `received SIGTERM` | `info` | `core::process-handlers` | The process receives `SIGTERM`. Shutdown follows | none |
| `received SIGINT` | `info` | `core::process-handlers` | The process receives `SIGINT`, as from Ctrl-C. Shutdown follows | none |
| `crash` | `error` | `core::process-handlers` | An uncaught exception or unhandled rejection. Shutdown follows, and the process exits with code 1 | `error` |
| `added shutdown action` | `trace` | `core::shutdown` | A shutdown action is added | `id`, `phase` |
| `running shutdown action` | `trace` | `core::shutdown` | A shutdown action starts | `id`, `phase` |
| `error running shutdown action` | `error` | `core::shutdown` | A shutdown action throws or rejects. The others still run | `error`, `id`, `phase` |
| `timeout running shutdown action` | `error` | `core::shutdown` | A shutdown action takes longer than `shutdownActionTimeout`, 10 seconds by default | `id`, `phase` |
| `shutdown timed out` | `error` | `core::shutdown` | Shutdown takes longer than `shutdownTimeout`, 25 seconds by default. What is left is dropped | `ids`, the actions left |
| `shutdown complete` | `info` | `core::shutdown` | Shutdown has finished | none |
| `loop started` | `info` | `core::loops` | A loop starts | `id` |
| `loop stopped` | `info` | `core::loops` | A loop stops | `id` |
| `loop tick` | `debug` | `core::loops` | A loop runs | `id` |
| `loop already started` | `warn` | `core::loops` | A loop that is running is started again | `id` |
| `loop not found when removing` | `warn` | `core::loops` | `remove()` is called with the ID of a loop that does not exist | `id` |

The settings named here are described under [`sr.config`](api.md#srconfig).

In the shutdown action records, `phase` is the start-up step the action was added in: `onBind`, `afterBind`, `onLoad` or `onRun`, or `running` for an action added after start-up.
The framework has shutdown actions of its own, which appear in a service's logs alongside the service's actions.
It adds `core::load` and `core::process-handlers` at start-up.
During shutdown it runs `core::loops`, and `core::start-up` when shutdown starts before start-up has finished, both with the phase `shutdown`.
