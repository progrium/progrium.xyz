---
title: "Wanix Run"
date: "2026-11-30"
status: draft
description: "Design and protocol specification for Wanix Run, a portable execution and supervision system for tasks across different environments."
---

**Design and protocol specification · Draft v0.1 · November 30, 2026**

Wanix Run is a portable execution and supervision system for programs running in different environments. Its central abstraction is a task: executable work described independently of the mechanism or location of execution. An executor realizes a Hyper9 namespace for a program, starts an ordinary process, and reports its lifecycle. Placement chooses an executor; supervision manages work over time.

Run is useful as a standalone CLI and library, as a local process manager, and as the distributed execution layer of Wanix Grid. The same task interface can drive a native subprocess, a hardware-isolated Hyper9 process, a WASI runtime, a container, a browser Worker, or remote infrastructure. It does not pretend these environments have equivalent isolation, compatibility, or resource guarantees.

This document consolidates the original task-placement notes and subsequent Wanix Run design discussion. It describes proposed contracts, not existing implementation guarantees. Examples use provisional syntax; requirements marked MUST or SHOULD describe the intended v1 behavior.

## 1. Design principles and scope

- **Namespaces are the execution environment.** Files, I/O, devices, network access and services are composed using Hyper9 namespace semantics, not a collection of executor-specific attachment APIs.
- **Execution is interchangeable.** Executors implement a common protocol while advertising the binary formats, namespace realization, isolation and lifecycle operations they support.
- **Isolation is independent of namespace semantics.** An executor can provide a composed namespace without confining the program to it. Weak isolation must be explicit.
- **Placement is policy.** A task owner selects an executor from those it can access. Format detection, namespace bindings, configurable policies and scripts can participate; a central scheduler is not required.
- **Capacity and content caches belong to resource pools.** Several executors on one machine usually share the same CPU, memory, GPU and local cache.
- **Prefer ordinary file interfaces.** 9P is the canonical executor protocol; Go interfaces are convenient adapters. Use the Plan 9 `clone`/`ctl` idiom for allocation. Configuration can remain ordinary configuration files.
- **Local first, distributed when useful.** Neither Wanix Link nor Wanix ID is required for local use. Remote connectivity, identity and storage remain independent services.

### Component boundaries

| Component | Responsibility |
| --- | --- |
| Wanix Run | Tasks, executor protocol, format detection, placement, supervision, CLI |
| Hyper9 (H9) | Namespace kernel, composition, exports, realization primitives, isolated execution |
| dotfs | Indexed file trees, content hashes, cache, synchronization and atomic file publication |
| Wanix Link | Discovery, authenticated peer transport, relay, service gateway |
| Wanix ID (Hankoid) | Identity, credential issuance, delegated authority, approval and revocation |

```mermaid
flowchart TD
    U[CLI / application / supervisor] --> T[Run task manager]
    T --> F[Format resolver]
    T --> P[Placement policy]
    T --> N[Hyper9 namespace kernel]
    P --> M[Node resource pools and cache metadata]
    T --> E[9P executor protocol]
    E --> H[Hyper9 executor]
    E --> W[WASI / browser executor]
    E --> D[Native / Docker / SSH executor]
    H --> R[Namespace realization]
    W --> R
    D --> R
    R --> N
    R --> S[dotfs / live 9P services]
    E -. optional remote transport .-> L[Wanix Link]
    T -. optional credentials .-> I[Wanix ID]
```

Run does not implement a new namespace kernel, VPN, identity provider, container image format, or distributed consensus system. Cluster management is a higher-level consumer of Run, not a core dependency.

## 2. Tasks and executors

A task is managed work: a description, owner, current execution (if any), status, and lifecycle policy. The task manager may start a process, wait for it, restart it, or place a later execution elsewhere. A process is an ordinary running program in its executor's environment. No special process abstraction or terminology is required.

A node can host multiple named executors, e.g. `native`, `h9`, `docker`, and `wasi`. An executor is an implementation of the execution mechanism, not a machine. The same implementation can be instantiated with different administrative configuration. A remote executor is simply an executor accessed over a remote connection.

An execution ID identifies one attempt to start a task. It is not a new kind of process or a PID. It is used for reliable submission, lookup after reconnect, and correlating status and results. Runtime PIDs are optional metadata, local to the runtime that assigns them.

### Standalone interfaces

- `wanix run`: submit executable work, optionally choosing an executor, task file or placement policy.
- Task manager: manage task descriptions, placement, status, lifetime and execution references.
- Executor server: implement the canonical 9P execution interface.
- Embeddable Go client/library: use the same semantics without requiring a CLI or network transport.
- Optional supervision programs: consume task events and wait records, restart tasks and maintain services.

## 3. Executor catalog

These are possible implementations, not commitments that every feature works on every platform.

| Executor | Program environment | Namespace realization / isolation considerations |
| --- | --- | --- |
| `native` | Host subprocess | Host filesystem mapping; typically no confinement unless a host sandbox is configured |
| `h9` | Hyper9 execution | Direct namespace integration; hardware-assisted isolation when supported |
| `wasi` | WASI, e.g. wazero | Filesystem and syscall adapters; runtime-enforced sandbox |
| `docker` | Docker or Podman container | Mount realized namespace; container isolation depends on configuration |
| `ssh` | Existing remote machine | Remote helper realizes the namespace; isolation depends on remote environment |
| `linux` | Linux VM | Namespace exported into guest, guest-side mounts or root filesystem |
| `browser` | Webframe/headless browser | Browser APIs and DOM, namespace bridge; advertise actual isolation |
| `inline` | Wasm in namespace-kernel Worker | Direct calls; low overhead, limited preemption |
| `worker` | Browser Worker | MessagePort/9P bridge; independent Worker lifecycle |
| `page` | Browser main thread | DOM access, asynchronous syscall handling, limited preemption |
| `unkernel` | Linux in a web runtime | Guest filesystem adapter; web runtime constraints |
| `v86` | Emulated x86 machine | Guest OS compatibility and namespace integration |
| `edge` | Cloudflare Workers or similar | Isolate lifecycle and limits; only supported workloads |
| Cloud/CI adapters | Managed containers, functions, jobs | Provider-specific staging, lifetime and cancellation limitations |

H9, native, and WASI are good initial reference backends. SSH, Docker and webframe broaden the immediate usefulness. Cloud and browser backends should not be advertised as general-purpose executors until their namespace and lifecycle semantics are implemented and tested.

## 4. Task description format

The task format is a versioned, declarative, line-oriented text document, conventionally saved as `*.task`. It is suited to hand editing, generation by programs, and version control. The same directives can be used to configure an allocated task through its control file. A task file contains configuration, not imperative lifecycle commands such as `start` or `kill`.

### Example

```text
version 1
name transcribe
image /bin/whisper
kind linux-amd64
argv whisper -m /models/base.bin /work/talk.wav
dir /work
env LANG en_US

ns copy
mount grid!storage!9p /work
bind node:/dev/gpu /dev/gpu
require /models/base.bin
needs device /dev/gpu
needs mem 2G
needs isolation hardware
executor /exec/gpu
prefer locality
limit mem 4G
restart on-failure
```

### Directives

| Directive | Meaning |
| --- | --- |
| `version 1` | Format version, required for serialized task files |
| `name NAME` | Human-readable label |
| `image PATH [HASH]` | Executable path; optional content-hash pin |
| `kind KIND` | Executable kind/ABI, explicit or resolved by format detection |
| `argv ARG...` | Complete argument vector, including argv[0] |
| `dir PATH` | Working directory in task namespace |
| `env KEY VALUE` | Environment entry, repeatable |
| `ns copy\|remote\|empty` | Initial namespace selection |
| `mount SOURCE TARGET` | Mount a filesystem tree into the namespace |
| `bind [-b\|-a] SOURCE TARGET` | Replace, prepend, or append namespace binding |
| `unmount TARGET` | Remove a binding, subject to namespace kernel semantics |
| `require PATH...` | Content required locally before execution begins |
| `needs KEY VALUE...` | Hard eligibility or admission requirement |
| `prefer KEY VALUE...` | Advisory placement preference |
| `executor PATH` | Executor or ordered candidate collection |
| `placement NAME` | Configured placement policy |
| `limit KEY VALUE` | Enforced resource limit |
| `option TYPE KEY JSON` | Executor-type-specific execution option |
| `restart POLICY` | Task supervision policy, e.g. `never`, `on-failure`, `always` |

### Parsing and normalization

Proposed v1 rules:

- UTF-8, one directive per line. Blank lines and whole-line `#` comments are ignored. Ordinary arguments are separated by spaces/tabs; double-quoted strings use JSON string escapes. No shell expansion, globbing, command substitution, or implicit interpreter evaluation.
- The `option` directive consumes a JSON value as the rest of the line after its type and key. Structured JSON values may be used; serialize each on one line.
- Namespace operations retain declaration order. Repeatable fields are represented as ordered lists where order matters; repeated environment keys and option keys are rejected in task files rather than silently overwritten.
- Unknown directives or unsupported format versions fail validation. New fields need explicit versioning or documented extensions. Missing required values and contradictory hard requirements fail before execution.
- `argv` defaults to the executable path as argv[0] if absent. An explicit empty argument is represented by `""`. An absent `kind` invokes format detection. A task may use an explicit executor without identifying a recognized format if that executor accepts the artifact.
- Resource quantities should normalize to exact bytes/counts/durations internally. For the examples, `K`, `M`, `G` denote powers of 1024; the wire grammar must standardize units before independent implementations ship.
- All paths naming files inside the task refer to its intended namespace, never implicitly to the task manager's host filesystem. Relative CLI paths are resolved by the submitting environment. Executor-specific paths are explicitly identified.

### Namespace modes

- `copy`: clone the submitting namespace's composition, not its file contents. It can remain dependent on the submitting node.
- `remote`: use the selected executor node's authorized default namespace, similar to `rcpu`; optionally mount the origin's exported resources under a chosen path.
- `empty`: start with a blank namespace and compose the whole environment explicitly.

`node:/path` refers to an authorized resource on the selected execution node. It is resolved only after placement and does not imply access to arbitrary host paths.

Example of a reproducible build environment:

```text
version 1
name build
image /bin/make
kind linux-amd64
argv make all
dir /src
ns empty
mount https://registry.example/toolchain/v1 /
mount grid!storage!source /src
mount grid!storage!output /out
require /bin/make /bin/cc
needs mem 512M
prefer locality
```

The HTTPS mount assumes a configured dotfs-compatible static tree resolver. Grid service names assume a configured Link resolver. A task is portable only to the extent that its namespace dependencies are reachable and authorized. Pinning a single executable does not pin its libraries or other dependencies; reproducibility requires versioned or hash-pinned dependencies as well.

## 5. Hyper9 namespace references and realization

Run consumes the Hyper9 namespace kernel rather than introducing a separate namespace service. The namespace kernel manages composition, export and attachment. Run requests composition and passes authorized references to executors. Link is one possible provider-address resolver; ID is one possible identity and credential authority.

### Namespace reference

```go
type NamespaceRef struct {
    Provider string
    Export   string
}
```

Examples:

```text
ns local!ns 8f92a7c1
ns grid!laptop!ns 8f92a7c1
```

The provider identifies the namespace service. The export identifies a view served by that provider, used as the 9P attach name (`aname`). Neither field is a credential. Knowing a reference does not authorize its use. Local references may be resolved through in-process handles rather than serialized 9P, with equivalent access and lifetime semantics. `local!ns` is meaningful only in a resolver context that identifies the correct local provider.

The existing Hyper9 namespace kernel should be the basis of this interface. The following is the proposed shape, not a claim about its existing filesystem layout:

```text
/ns/clone
/ns/<id>/ctl
/ns/<id>/root/
/ns/<id>/mounts
/ns/<id>/exports/clone
/ns/<id>/exports/<id>/ctl
/ns/<id>/exports/<id>/info
/ns/<id>/exports/<id>/ref
```

Opening `clone` allocates an object and returns its control fid. Copying an existing namespace is a separate `copy <id>` operation. A namespace export names an allowed root, principals, access mode and lifetime. Multiple exports can reference the same namespace with different rights.

Example export configuration:

```text
root /
allow machine:build1
mode rw
lease 60s
publish
```

`allow` is resolved to a stable authenticated principal, not a mutable display name. Reading `ref` returns the provider/export pair. `renew` and `revoke` manage validity. Providers MUST validate authorization on attach and enforce expiry/revocation on active access, including previously opened fids. Revocation cannot recover bytes already read or revoke independent local copies.

```mermaid
sequenceDiagram
    participant T as Task manager
    participant N as Hyper9 namespace provider
    participant E as Executor
    T->>N: Compose namespace and publish scoped export
    N-->>T: Provider + export ID
    T->>E: Start execution with namespace reference
    E->>N: Authenticated dial / attach(export ID)
    N-->>E: Root fid and authorized view
    E->>E: Realize namespace and launch process
    E->>N: Live filesystem operations as needed
    E-->>T: Process status / exit record
```

The namespace is referenced, not serialized or copied wholesale. The provider retains it while exports, active references or explicit retention require it. A live export sees namespace changes according to the kernel's bind/mount consistency rules. Already-open file handles need not be rebound when the mount table changes. Provider disappearance causes dependent filesystem operations to fail; a task's recovery policy determines what happens next.

### Executor-local resources

A task may need both remote files and devices local to the execution node. Avoid routing local device traffic through the submitting node. The task manager resolves `node:` resources after placement and uses a target-side Hyper9 namespace provider to compose the final view, mounting the origin's namespace or other exports and binding local resources into it. Executors can use an H9 namespace-realization helper to realize that final reference in their runtime.

```mermaid
flowchart LR
    A[Origin namespace: bin, work, models] -->|9P / dotfs| B[Target-side Hyper9 namespace]
    G[Authorized local GPU] --> B
    B --> E[Executor realization]
    E --> P[Program]
```

The final composition must not silently grant access to the target's entire host filesystem. A target-side composition service may require scoped authority to create namespaces and bind the allowed resources. Namespace placement and process placement are related but separate decisions.

### Realization strategies

A reusable H9 realization layer should expose the same logical namespace using whichever mechanisms the executor requires:

| Runtime | Realization mechanism (examples) |
| --- | --- |
| Native Linux | FUSE or kernel 9P, optionally a private mount namespace and root switch |
| Native macOS | FUSE or FSKit where supported, plus separate sandbox enforcement |
| Native Windows | WinFsp or equivalent, plus separate sandbox enforcement |
| H9 | Direct integration with namespace kernel |
| WASI | Filesystem adapter, preopens and runtime syscalls |
| Docker | Namespace exposed through supported root/volume mechanisms |
| SSH | Remote H9/helper or filesystem mount on the target |
| Browser | 9P-backed APIs over local messages or WebSocket |

A conceptual H9 adapter interface:

```go
type NamespaceRealizer interface {
    Realize(ctx context.Context, ref NamespaceRef) (Environment, error)
}
```

`Environment` is a runtime-specific handle (mounted path, writable filesystem interface, or 9P session) with explicit cleanup. The precise Go filesystem and environment interfaces belong to H9. Run does not require a particular native mount technology. An executor owns the resources it realizes and releases them after process termination or failed setup.

### Namespace semantics versus isolation

An executor may expose the same composed namespace but not prevent a program from reaching the host outside it. For example, a native executor that starts a subprocess from a FUSE mount with that mount as its working directory has not changed the meaning of absolute host paths or prevented host file access. It MUST advertise the weaker behavior, reject strict-root requirements it cannot meet, and never claim H9-equivalent confinement. The implementation should distinguish namespace mapping fidelity (root versus mapped paths, live versus materialized) from isolation strength.

The task owner can request isolation and namespace semantics as hard requirements; the executor independently enforces them at admission. A malicious remote executor can read data provided to it, irrespective of its advertised program sandbox. Remote execution requires trust in the node as well as isolation from the program.

### Standard I/O through the namespace

No executor-specific stdio transport, `FDs` field, or terminal-forwarding protocol is required. The task manager binds the desired sources and sinks into the namespace:

```text
/dev/stdin
/dev/stdout
/dev/stderr
```

Executors initialize the runtime's ordinary standard streams from those paths, with the appropriate access modes. Pipes, files, consoles and null devices are provided by the namespace. Interactive terminal features can be exposed as additional namespace services. A proposed v1 convention is for the task manager to explicitly supply null/default streams when no interactive I/O is requested; a missing required stream is a setup error, not permission to inherit unrelated host descriptors. Output EOF requires the task manager to release its corresponding pipe handles when execution ends.

## 6. dotfs in namespace realization

Hyper9 supplies composition; dotfs supplies efficient tree distribution. A namespace can contain a mix of dynamic services and static or synchronized file trees. The realization layer selects a suitable strategy per mount.

| Strategy | Semantics | Examples |
| --- | --- | --- |
| Live | Forward filesystem operations over 9P or equivalent | Pipes, devices, service control files |
| Cached | Use dotfs metadata/index and hash-addressed content on demand | Source trees, dependencies, toolchains |
| Materialized | Populate a local tree before launch | Static toolchains, compatible native/container roots |

```text
/bin       materialized   versioned toolchain
/lib       materialized   libraries
/src       cached         source tree
/out       live           output store
/dev       live           devices and I/O
```

Cached mounts may use dotfs `.fs/index` for metadata, `.fs/events` for changes, conditional path operations, and staged commits for atomic publication. Large trees can be indexed lazily. Content hashes make deduplication across namespaces and repeated executions possible. The node's shared cache is keyed by verified content hashes, with authorization checked before content is disclosed or reused on behalf of a principal. Cache membership must not become a cross-tenant content oracle.

The image and `require` paths should be fetched and verified before process launch when they refer to indexable content. `require` is a hard setup condition, unlike background prefetch hints. Unhashable/live resources cannot be claimed as verified cached files. A failure to prepare a required file produces a setup failure, with no program launched. A tree-level required-file flag is a possible dotfs extension, not necessary for the initial Run protocol.

Placement can estimate missing bytes using the required hashes and a node-level cache query. This matters for large models, toolchains and dependencies; the least-loaded node may be the slowest if it must fetch gigabytes before starting.

Writable materialized mounts require explicit synchronization, conflict and failure semantics. They are not equivalent to live mounts. A v1 backend that cannot preserve required write or live-file semantics must reject the task or use a supported live realization rather than silently degrade it. Publishing output through staged commits and conditional updates reduces partial-output and retry hazards but does not provide exactly-once external effects.

## 7. Executor configuration and options

Distinguish three levels of configuration:

1. **Instance configuration** provisions a named executor (administrator-controlled).
2. **Execution options** specialize one invocation for that executor type.
3. **Program arguments** belong to the program being launched.

### Instance configuration

```toml
[executors.native]
type = "native"

[executors.h9]
type = "h9"

[executors.docker]
type = "docker"
socket = "/var/run/docker.sock"

[executors.build1]
type = "ssh"
host = "build1.example.com"
user = "builder"

[executors.browser]
type = "webframe"
headless = true
```

An executor instance appears under `/exec/<name>`. Type is a stable implementation identifier used for option selection; name is an instance alias. Secrets and administrative configuration are not automatically exposed to tasks. Default execution options may be configured separately from administrative settings.

### Per-execution options

Executors advertise their options through `/exec/<name>/options`, a JSON Schema describing an object. The schema is a public contract, not a way to expose privileged instance configuration.

```json
{
  "type": "object",
  "properties": {
    "image": {"type": "string", "description": "Base container image"},
    "runtime": {"type": "string", "description": "Configured container runtime"}
  },
  "additionalProperties": false
}
```

Example options: H9 personality/architecture, WASI fuel, Docker base image/runtime, browser viewport, cloud region or instance type. They are backend-specific and may affect portability. An option such as `image` must not silently replace the supplied task namespace; it must have documented composition semantics. No option may bypass authorization or a requested isolation boundary.

Task-level options are qualified by executor type:

```text
executor /exec/build
option docker image "alpine"
option h9 personality "linux"
```

The task manager supplies only options applicable to the selected type. If an option is required for correctness, express that as an explicit type/capability/placement constraint, not as an option silently ignored on a different executor. The placement layer rejects candidates whose option schemas cannot accept the applicable options.

Proposed merge order (lowest to highest priority): executor instance defaults, matched format-rule defaults, task options, explicit CLI options. Administrative restrictions always win. Unqualified CLI options apply to the chosen executor and should restrict eligibility to candidates that accept them. Invalid options cause errors; no silently ignored keys.

## 8. Binary format detection

Run has its own configurable analogue of `binfmt_misc`. It resolves an artifact to an executable kind, interpreter (if any), executor or candidate collection, and default execution options. It is not a host kernel registration mechanism and need not modify the host's executable handling.

```toml
[[ "[[" ]]formats]]
name = "wasm"
magic = "0061736d"
executor = "/exec/wasm"

[[ "[[" ]]formats]]
name = "linux-amd64"
kind = "elf-linux-amd64"
executor = "/exec/h9"
options = { personality = "linux" }

[[ "[[" ]]formats]]
name = "javascript"
extension = ".js"
executor = "/exec/browser"

[[ "[[" ]]formats]]
name = "python"
extension = ".py"
executor = "/exec/native"
interpreter = "/bin/python3"
```

Match types: magic bytes with offset and optional mask, parsed executable headers, extensions, shebangs, and path patterns. Rules are ordered; the first applicable matching rule wins. The actual image must still satisfy executor capabilities and admission checks. A Wasm magic number alone does not distinguish WASI from Go JS or other ABIs, and ELF headers do not always identify the complete target OS/ABI; accurate format classification may need imports, notes, interpreter metadata, or explicit `kind`. Avoid treating ambiguous magic as sufficient proof of compatibility.

When an interpreter is selected, the manager constructs the actual executable/argument vector explicitly (interpreter and fixed arguments, original script path, then the script's arguments), without shell evaluation. Both interpreter and script must be accessible within the authorized namespace. Shebang parsing, recursive interpreter resolution and limits on recursion should be standardized; reject cycles. Interpreter paths must not accidentally resolve on the host outside the task environment.

Executor selection precedence:

1. CLI `-x`.
2. Executor specified by the task description.
3. Applicable format rule.
4. Configured default executor or executor collection.

Format/kind detection and interpreter resolution are logically separate from selecting an executor: pinning an executor does not necessarily disable interpreter resolution. Explicit kind and program arguments remain authoritative. After resolution, placement requirements still apply.

Start with ordinary configuration. If introspection becomes useful, expose the effective configuration as read-only `/exec/formats` (no separate `/fmt` hierarchy). Namespace bindings can give rules different meanings in different environments: `/exec/wasm` might be a local WASI executor or an authorized remote collection. A format configuration is policy controlled by the task owner or administrator, not by untrusted program files.

```go
type FormatResolver interface {
    Resolve(ctx context.Context, ns NamespaceRef, image string) (Invocation, error)
}

type Invocation struct {
    Kind        string
    Executor    string
    Interpreter []string
    Options     map[string]json.RawMessage
}
```

## 9. Executor protocol (9P)

The canonical executor interface is a synthetic file server. Independently implemented executors and embedded Go executors must have equivalent semantics. A transport adapter may use local IPC, direct function calls, or remote authenticated 9P connections.

```text
/exec/
    default                 # optional namespace binding
    formats                 # optional read-only effective config
    <name>/
        info
        options
        clone
        <id>/
            ctl
            spec
            status
            wait
```

`<id>` identifies an allocated execution slot. This document uses one directory per slot directly under the executor (no separate `attempts/` hierarchy). The submitting manager also supplies a stable execution attempt identifier for idempotency and recovery. A protocol implementation must document how it maps these identifiers and permits lookup after reconnect.

### Capabilities

Reading `/exec/h9/info` might return:

```text
version 1
type h9
kinds linux-amd64 wasi
namespace h9
namespace-modes root live cached
isolation hardware
pool local
parallel 16
threads yes
preempt yes
ephemeral no
signals interrupt terminate kill
limits mem 32G
devices /dev/gpu
```

- `kinds` lists supported executable formats/ABIs.
- `namespace` and `namespace-modes` indicate supported namespace semantics, realization and mapping fidelity.
- `isolation` describes actual enforced isolation, not just the available filesystem. Suggested initial identifiers: `none`, `os`, `container`, `hardware`, `wasm`, `browser`, `isolate`. These are not a universally ordered security ranking.
- `pool` identifies the underlying resource pool. `parallel` is an executor concurrency limit, not additional machine cores.
- `threads`, `preempt`, `signals`, `ephemeral`, `limits` communicate lifecycle and runtime constraints. Advertised limits must correspond to enforceable behavior; unknown or unenforceable hard limits reject the request.
- `devices` describes local resource availability/capabilities. Actual device access must still be granted and bound into the task namespace.

Metadata is advisory for placement. An executor must independently revalidate compatibility, authority, quotas and availability during admission. Static capability data should change only when the executor is reconfigured; clients must tolerate changes and refresh their view.

### Allocate and configure

Open `/exec/<name>/clone` for read/write. This allocates an execution slot and returns its control fid. Reading that fid returns the allocated slot ID. Writes configure the slot just as writes to `<id>/ctl` would.

The manager sends a resolved execution specification, not the original task description:

```text
attempt 8a4f3b21-7ad0-4f73-8a17-6db8fb50b15e
task laptop!42
image /bin/whisper
kind linux-amd64
argv whisper -m /models/base.bin /work/talk.wav
dir /work
ns grid!gpu1!ns 8f92a7c1
env LANG en_US
require /models/base.bin
limit mem 4G
option personality "linux"
start
```

The namespace reference identifies the final, authorized composition. Standard streams are in the namespace. There are no `fd` directives, placement preferences, restart policy or namespace composition commands in this resolved spec. The executor may perform additional realization/staging without changing the task's logical namespace. Executor options are unqualified because the executor is already selected. The optional task label is for correlation, not proof of authority.

The `start` command commits and freezes configuration, validates, realizes the namespace, prepares required content, applies limits, and starts the process. Successful start acknowledges that the execution was launched (it may already have exited by the time the acknowledgement arrives). Failed setup before launch produces a stable terminal setup-failed result. Further configuration changes are rejected. Slow setup may be visible as `preparing` through `status`.

Suggested framing: one complete directive per 9P write, with optional trailing newline; clients send one line at a time and keep each within the negotiated maximum write size. An implementation must reject malformed commands without partially applying them. If bulk configuration is added later, define its atomicity and framing separately. Reads of ordinary records follow normal 9P offset/count semantics.

### Control and results

```text
signal interrupt
signal terminate
kill
renew
```

Signal names and supported behavior are advertised; an unsupported signal returns an explicit error. `kill` is the common forced-termination request, not a guarantee that every backend can immediately stop a process. An executor unable to forcibly terminate must say so and cannot accept a hard preemption requirement. Lease renewal semantics are discussed below.

Reading `status`:

```text
state running
task laptop!42
attempt 8a4f3b21-7ad0-4f73-8a17-6db8fb50b15e
pid 341
```

`spec` returns the normalized, committed execution spec, excluding credentials and any secret option values. `status` returns a snapshot. `wait` blocks until a terminal outcome, then returns an immutable result, readable by multiple authorized clients without consumption:

```text
reason exit
code 0
elapsed 4.821s
```

Initial reasons: `exit`, `trap`, `killed`, `setup-failed`, `resource-limit`, `owner-lost`. `code` is optional where the runtime has no meaningful numeric code. Add a diagnostic message when available; diagnostics must not expose secrets. A connection failure is an observation by the manager, not a verified executor exit reason.

```mermaid
stateDiagram-v2
    [*] --> allocated
    allocated --> preparing: start
    allocated --> expired: unused slot lease
    preparing --> running: process launched
    preparing --> failed: setup failure
    preparing --> killed: cancelled before launch
    running --> exited: normal/error exit
    running --> killed: termination confirmed
    running --> failed: trap or resource failure
    expired --> [*]
    exited --> [*]
    failed --> [*]
    killed --> [*]
```

### Idempotency, leases and disconnects

- Closing a control fid or cancelling a blocking `wait` read MUST NOT by itself kill an already-running process. 9P `Tflush` cancels the outstanding request, not the execution. Cancelling `start` may leave its outcome uncertain; query by attempt ID before retrying.
- Uncommitted slots expire. Duplicate submissions with the same authenticated owner and attempt ID MUST NOT create a second execution; replaying a committed attempt returns the existing outcome, and mismatched specs conflict. Implementations must retain attempt mappings and terminal outcomes for a documented recovery window. Crash-safe deduplication across executor restarts is only guaranteed if the backend persists sufficient state.
- Running executions have an owner lease, renewable independently of any one connection. A lease can be maintained by a durable task manager for background services. Expiry requires the executor to stop work if supported and invalidate any attempt-scoped resource access it controls. Leases do not guarantee that an unreachable or noncompliant backend actually stopped. Lease duration, renewal framing, retention and recovery are v1 protocol details to settle.
- On lost contact, the task manager records an unknown/unreachable outcome, not a confirmed exit. It should attempt reconnect and lookup. A restart onto another executor may duplicate effects if the original process still runs. Conservative policies should avoid restarting non-idempotent work until termination or fencing is established.
- An executor is responsible for releasing realized namespaces and other runtime resources once execution is confirmed terminal. Namespace export validity and execution lease validity must be coordinated; neither renews the other implicitly.

These rules provide a path to reliable retries, not exactly-once execution. Strong fencing, durable admission records and effect deduplication are higher-level requirements.

## 10. Go executor API

A small Go interface mirrors the wire semantics. Names and concrete types are illustrative; implementations should be developed against the wire conformance suite.

```go
type Executor interface {
    Info(ctx context.Context) (Info, error)
    Options(ctx context.Context) (json.RawMessage, error)
    Start(ctx context.Context, spec ExecutionSpec) (Execution, error)
    Lookup(ctx context.Context, attemptID string) (Execution, error)
}

type Execution interface {
    ID() string
    Status(ctx context.Context) (Status, error)
    Signal(ctx context.Context, signal string) error
    Kill(ctx context.Context) error
    Renew(ctx context.Context) error
    Wait(ctx context.Context) (ExitStatus, error)
}

type ExecutionSpec struct {
    Attempt   string
    Task      string
    Image     string
    ImageHash string
    Kind      string
    Args      []string
    Env       []string
    Dir       string
    Namespace NamespaceRef
    Limits    Limits
    Require   []string
    Options   map[string]json.RawMessage
}
```

`Execution` is just an API handle to an execution and its lifecycle/result, not a new kind of process. `Args` includes argv[0]; environment entries are `KEY=VALUE`. `Start` has the same admission/idempotency semantics as the 9P `start` command. `Lookup` is scoped to the authenticated caller and recovery window. A local API may wrap an executor directly; a remote implementation wraps the 9P client.

```go
// Illustrative SDK usage, not an existing API.
backend := docker.New(config)
srv := exec.NewServer(backend)
srv.Serve(listener)

remote := exec.NewClient(conn)
execution, err := remote.Start(ctx, spec)
```

Keep the task-level spec distinct from this resolved spec. Task placement, namespace composition directives and supervision policy do not belong in `ExecutionSpec`. There is no executor-level `Load` method: resource telemetry belongs to the shared pool interface.

## 11. Node resource pools and telemetry

A machine may expose native, H9, Docker and WASI executors simultaneously. They usually compete for the same underlying resources. Counting each executor's machine capacity independently would substantially overestimate available capacity.

The initial model is one resource pool per node. Executors refer to their pool in `info`; additional pools can represent genuinely distinct or administratively partitioned resources later.

```text
/node/
    info
    capacity
    load
    cache
/exec/
    native/info
    h9/info
    docker/info
```

Example `capacity` and `load` records:

```text
# capacity
cpu 16
mem 32G
gpu 1
gpu-mem 12G
```

```text
# load
cpu 0.23
mem 6G
gpu 0.40
gpu-mem 2G
```

Proposed normalization: utilization ratios are in the range 0–1; memory utilization is expressed as bytes used; `cpu` capacity denotes logical CPU count. Unknown or unavailable measurements are omitted, not represented as zero. Measurements carry sampling timestamps in the telemetry API. Browser-reported metrics may be estimates; a browser's resource pool is not necessarily the entire host machine.

The node-level cache interface answers authorized content-availability queries by hash. Placement can estimate required bytes missing from the pool. The precise cache-query framing is to be agreed with H9/dotfs. It does not belong in each executor's protocol.

Per-executor concurrency, configured quotas, supported formats, and runtime limitations are separate constraints. Placement should account for both pool utilization and available executor slots. One pool's capacity must be counted only once, even when several candidate executors reference it. Shared host resources across independently registered nodes are a later accounting problem.

```mermaid
flowchart TB
    A[Native executor] --> P[Local resource pool]
    B[H9 executor] --> P
    C[Docker executor] --> P
    P --> H[CPU / memory / GPU / host load]
    P --> D[Shared dotfs content cache]
```

Telemetry is advisory and can become stale. Executors and resource managers retain admission control and enforce actual resource limits. The first version does not require distributed reservations or global capacity accounting.

## 12. Placement

Placement is performed by the task manager, not the executor or the namespace kernel. It chooses from executors reachable and authorized in the task owner's management namespace. It may run entirely locally, consult remote resource information, or delegate ranking to an external policy.

### Dispatch pipeline

```mermaid
flowchart TD
    A[Parse task and resolve executable] --> B[Format resolution and executor selection]
    B --> C[Discover authorized candidates]
    C --> D[Filter hard requirements and options]
    D --> E[Rank by configured placement policy]
    E --> F[Compose target namespace and export]
    F --> G[Executor admission and realization]
    G --> H[Start process]
    G -->|Definite pre-launch rejection| E
```

Some inputs, particularly binaries and mounts supplied by `ns remote` or `node:` resources, are only known for a particular candidate. The manager may need to resolve or validate those inputs per candidate. Unknown information is not proof that a hard requirement is satisfied. Namespace preparation and resource admission can fail even after a candidate has passed preliminary filtering.

### Candidate selection

- **Explicit executor:** `wanix run -x /n/build1/exec/h9 make`. A single explicit instance pins the task and bypasses ranking; it does not bypass authorization or validation.
- **Namespace binding:** `/exec/default`, `/exec/wasm`, `/exec/gpu` or a similar alias selects the executors appropriate to an environment.
- **Ordered preferences:** a collection of candidate executors can be constructed with namespace bindings, or supplied explicitly in configuration. A union containing identical filenames does not automatically expose every constituent through an ordinary directory listing; candidate enumeration must preserve the underlying members through an H9 mount-table or explicit collection interface. This is a protocol detail to settle rather than assume.
- **Format dispatch:** chooses a default executor or candidate collection based on the artifact, as described in section 8.
- **Hard constraints:** reject incompatible kinds/architectures, unavailable required local devices, insufficient namespace fidelity, unsatisfied isolation, unsupported execution options, or enforceable limits that cannot be met.
- **Soft preferences:** score eligible candidates using load, locality, latency, cache availability, cost, affinity, or user-defined metrics.

A policy does not grant new authority, weaken hard requirements, or introduce executors outside its input candidate set. A node's advertised GPU can be a local requirement; alternatively, a task can explicitly mount an authorized remote GPU service and accept the associated latency.

### Built-in policies

| Policy | Behavior |
| --- | --- |
| `first` | Preserve declared preference order |
| `local-first` | Prefer local eligible executors |
| `least-loaded` | Prefer available shared resource capacity |
| `locality` | Prefer data locality and minimize missing required bytes |
| `random` | Distribute work among eligible candidates |
| `script` | Invoke an external placement program |

A policy ranks candidates rather than allocating resources. The executor makes the final admission decision. On a definitive pre-launch rejection, the manager may try another ranked candidate. On an uncertain submission outcome, it must resolve the attempt before trying another executor unless the task's policy explicitly permits duplicate execution.

### Configuration and CLI

```toml
[placement]
policy = "local-first"

[placement.policies.build]
command = ["/bin/place-build"]

[placement.policies.gpu]
command = ["/bin/place-gpu"]
```

```sh
wanix run --placement build make all
wanix run --placement gpu inference.wasm
wanix run -x h9 make all
```

Proposed precedence: explicit CLI placement policy, task description policy, configured default. A single pinned executor bypasses ranking. An explicitly selected candidate collection still permits ranking within that collection.

### External placement policy protocol

A script or executable is a first-class implementation of placement. The manager invokes a configured command with a versioned JSON request on stdin and reads a JSON array of candidate IDs from stdout. stderr is available for diagnostics. It runs in a fixed, configured execution environment so selecting the policy itself does not recursively require placement.

Example request (abridged):

```json
{
  "version": 1,
  "task": {
    "image": "/bin/make",
    "kind": "linux-amd64",
    "needs": {"mem": 536870912},
    "prefer": ["locality"]
  },
  "candidates": [
    {
      "id": "local-h9",
      "executor": "/exec/h9",
      "type": "h9",
      "node": "local",
      "pool": "local",
      "cpu_load": 0.85,
      "missing_bytes": 0
    },
    {
      "id": "build1-h9",
      "executor": "/n/build1/exec/h9",
      "type": "h9",
      "node": "build1",
      "pool": "build1",
      "cpu_load": 0.12,
      "missing_bytes": 1048576
    }
  ]
}
```

Candidate IDs are unique within this request. Paths are descriptive and namespace-relative, not new authority. The full v1 request schema should include relevant capabilities, pool snapshots and timestamps, required content estimates, and available executor slots where known. It should not include credentials, secret environment variables, or unrelated user files. Unknown metrics are omitted or null and must be handled explicitly by policy implementations.

A least-loaded placement policy can be as small as:

```sh
#!/bin/sh
jq -c '[.candidates | sort_by(.cpu_load // 2) | .[].id]'
```

The result is an ordered list:

```json
["build1-h9", "local-h9"]
```

Proposed v1 response semantics:

- Only IDs from the current request may appear. Duplicates are rejected.
- Omitted candidates are excluded by policy; an empty list means no acceptable placement.
- Nonzero exit status, invalid output, timeout, or excess output is a policy failure. Do not silently fall back to a less restrictive policy unless explicitly configured.
- Cancellation propagates to the policy program. Run sets bounded input/output and execution time and treats policy stdout as data, not shell commands.

A script can optionally receive a restricted management namespace containing authorized node tags, executor descriptions and custom metrics. It must not inherit unrestricted administrative credentials merely because the manager invokes it. The same policy can be implemented as an embedded Go function:

```go
type Placer interface {
    Place(ctx context.Context, req PlacementRequest) ([]CandidateID, error)
}
```

This contract permits both a simple shell script and a sophisticated scheduler to drive the same task manager. Global scheduling, reservations and cross-task fairness can evolve separately.

## 13. Task management and supervision

The task manager exposes managed work through another synthetic filesystem:

```text
/task/
    clone
    <id>/
        ctl
        spec
        status
        wait
        events
        exec
```

Opening `clone` allocates a task and returns its control fid. Read the task ID, write task description directives, then write `start`. A serialized task file can be loaded by a client and submitted using these same directives. Allocation does not automatically execute anything.

`spec` describes the committed task. `status` reports lifecycle, current execution reference, and restart count. `exec` identifies the current executor and execution slot/attempt, if any. `wait` returns the final task outcome, not the outcome of each intermediate execution. `events` can report intermediate execution changes for supervisors and UI clients. Its framing, cursor and retention behavior are proposed interfaces still to be standardized.

### Ownership and lifetime

Task ownership is independent of the selected execution node. A CLI or browser can own an interactive task; a persistent node or supervisor can own a service. Closing a submitting UI need not stop durable work. Durable ownership requires durable task records and namespaces whose providers and exports remain accessible after the client leaves.

A task that uses an ephemeral origin namespace cannot be made durable just by moving its record. Its inputs, outputs and I/O must be rooted in persistent or independently reachable services. Ownership handoff must transfer the lease and appropriate authority, and fail if those dependencies cannot be retained. The handoff protocol is future work.

### Supervision

A supervisor is an ordinary program consuming the task interface. It can observe wait records, trap or handle failure events, and start or restart work. Basic restart policies (`never`, `on-failure`, `always`) may be implemented by the manager or a standard supervisor using the same lifecycle interfaces. Restart intensity and backoff prevent runaway restart loops.

The Erlang/OTP-inspired extensions in the original notes are useful here: task monitoring, optional task links and failure notifications, supervision trees, one-for-one and group restart strategies. They need not be primitives of the executor protocol. Similarly, rolling updates replace executions rather than live-swapping program memory. Task descriptions and versioned dotfs trees can serve as deployment artifacts.

A task can be placed again after a confirmed process exit. Live process migration, transparent checkpoint/restore and arbitrary cross-runtime `exec` are not required for v1. Re-placement means starting an ordinary new process; the task's identity and history can persist across that transition.

### Higher-level cluster manager

An optional reconciler can maintain desired service replicas using Run, without becoming part of Run:

```text
/cluster/apps/transcribe/spec
/cluster/apps/transcribe/status
/cluster/svc/transcribe
```

The reconciler reads desired state, ranks eligible executors, starts tasks, observes readiness and exit results, and replaces failed executions. A stable service name can forward connections to ready instances. Shared, durable desired state and any leader-election/fencing mechanism are external dependencies. Neither the registry nor the executor needs to understand deployments or replica sets.

## 14. CLI experience

The CLI is a consumer of the same task and executor contracts, with convenient defaults. Syntax below is illustrative, not a frozen command-line grammar.

```sh
# Auto-detect executable format and choose an executor.
wanix run hello.wasm
wanix run ./linux-binary
wanix run app.js

# Choose the execution mechanism explicitly.
wanix run -x native make all
wanix run -x h9 ./tool
wanix run -x wasi tool.wasm
wanix run -x docker -o image=alpine /bin/sh
wanix run -x browser -o width=1920 -o height=1080 render.js
wanix run -x build1 make all

# Use a portable task description or placement policy.
wanix run -f build.task
wanix run --placement build make all

# Compose the environment (host paths require appropriate grants).
wanix run -x wasi --bind "$PWD:/work:ro" scanner.wasm
wanix run -x build1 --bind "$PWD:/src" make all

# Separate executor options from program arguments.
wanix run -x h9 -o personality=linux -- gcc -o main main.c

# Discover available executor options dynamically.
wanix run -x docker --help

# Persistent background work; the manager owns its lifetime.
wanix run -d --restart on-failure server
```

`-x` selects an executor instance or collection; `-o key=value` passes an executor-specific option. The CLI converts values according to the executor's option schema (for structured values, accept explicit JSON); invalid or ambiguous values are errors. Options before the program name are Run options; everything after it belongs to the program. `--` explicitly ends Run option parsing. Instance-level administrative configuration is not a command-line escape hatch for tasks.

Task inspection and management might use `wanix ps`, `wanix wait`, `wanix kill` and related commands, or direct file access. Logs can be provided by binding output to persistent files or logging services in the namespace; a separate executor logs protocol is not necessary. Exact command names for task management, binding flags and background-mode ownership are intentionally left open.

### End-to-end example: local and remote GPU execution

A user prepares a task containing a Linux binary, a model and input files from their laptop, but requires a GPU on the execution node.

```text
version 1
name transcribe
image /bin/whisper
kind linux-amd64
argv whisper -m /models/base.bin /work/talk.wav
ns copy
bind node:/dev/gpu /dev/gpu
require /models/base.bin
needs device /dev/gpu
prefer locality
executor /exec/gpu
```

1. Run reads the description and discovers eligible GPU executors from the management namespace. The local and remote candidates refer to their respective resource pools.
2. The placement policy considers runtime compatibility, device availability, isolation constraints, load and required bytes missing from each candidate's cache.
3. Run selects `gpu1`, composes a target-side H9 namespace containing an authorized export of the laptop's files, the local GPU service and namespace-based standard streams.
4. Run allocates an execution slot and submits the resolved namespace reference, image, arguments and applicable options. The executor attaches to the namespace and realizes it using live mounts and dotfs caching.
5. After the required content is locally available and verified, the executor starts the program. The GPU is accessed locally; file I/O follows the namespace.
6. The executor reports the ordinary process result through `wait`. The task manager releases resources, records the outcome and decides whether to restart according to policy.

A remote executor is not the only way to borrow a GPU: if the device is represented by a network-capable file protocol, a local executor could consume a remote GPU service mounted in the namespace. Performance and security depend on that device protocol. Run need not implement it.

## 15. Security and failure model

Run must separate the following authorities:

- Discovering an executor versus using it.
- Starting a process versus controlling or inspecting another user's executions.
- Exporting a namespace versus attaching to an export.
- Accessing a resource through the namespace versus escaping the namespace on a weakly isolated host.
- Receiving a task-specific credential versus accessing the owner’s machine or account keys.

For local standalone use, OS identity, local permissions and explicit exports may suffice. Remote deployments can integrate Wanix ID to issue machine/service credentials and request additional authorization, and Wanix Link to establish authenticated connections. These are adapters; the executor protocol does not embed OAuth flows, rely on a particular transport, or assume a trusted global network. Service authorization is enforced at the executor and namespace provider, not inferred from reachability or a caller-provided owner string.

Executable inputs and format rules should be validated without executing untrusted parsing hooks. Backends must not inherit host secrets, unrelated environment variables or file descriptors by default. Weak isolation should be treated as unsuitable for untrusted programs. Namespace references, status, logs and error messages must not reveal bearer credentials. Cache access and administrative options must remain scoped to the caller's authority.

| Failure | Required handling |
| --- | --- |
| No eligible executor | Clear placement error with non-sensitive reasons |
| Executor refuses admission | Try another ranked candidate only if launch definitely did not occur |
| Required file missing or hash mismatch | Fail setup without starting the program |
| Namespace export expires/revoked | Provider invalidates access; manager/executor applies applicable termination policy |
| Client disconnects | Respect owner/lease policy; do not infer process exit |
| Executor unreachable | Mark outcome unknown and attempt reconciliation |
| Process exits | Record result; supervisor decides restart |
| Node restarts | Recover if supported; otherwise expose uncertainty and documented loss of state |
| Task manager disappears | Owner lease eventually expires unless ownership is durably retained |

Exactly-once side effects, distributed transactions, and automatic recovery of arbitrary running process state are explicitly outside initial scope.

## 16. Implementation plan and conformance

The independent workstreams should converge on protocol fixtures and conformance tests rather than a shared monolithic implementation.

| Track | Deliverable | Dependencies |
| --- | --- | --- |
| `run/spec` | Task and resolved execution parsing, serialization, validation | Agreed text grammar and fixtures |
| `run/exec` | 9P server/client, Go interfaces, lifecycle tests | Execution contract; fake backend |
| H9 namespace realization | References, exports, adapter and cleanup semantics | Existing H9 kernel; dotfs interfaces |
| `run/exec/native` | Reference native backend | Executor API; realization adapter |
| `run/exec/h9` | H9 isolated backend | Executor API; H9 integration |
| `run/exec/wasi` | WASI backend | Executor API; filesystem adapter |
| Other executors | Docker, SSH, browser, additional adapters | Executor API; runtime-specific realization |
| `run/format` | Format detection, interpreter resolution | Task model; test artifacts |
| `run/place` | Built-in policies and external script runner | Capability/telemetry/request fixtures |
| `run/task` | Task allocation, state, submission, wait and recovery | Executor client; namespace and placement interfaces |
| `run/supervise` | Restart policies and supervisor programs | Task lifecycle/events |
| `run/cmd` | CLI, config, dynamic option help | Task and executor client contracts |

Suggested integration milestones:

1. Freeze initial task/execution grammar, namespace reference contract and executor lifecycle. Publish fake executor, fake namespace provider, parser fixtures and conformance harness.
2. Bring up the native and H9 executors with a local namespace, conventional standard streams, format detection and explicit execution selection. Run must be useful without Grid infrastructure.
3. Add WASI and a second independent runtime, node resource telemetry, shared dotfs realization and configurable script placement.
4. Run across two nodes using authenticated 9P and optional Link/ID adapters. Test reconnection, leases, cache locality and duplicate submission.
5. Add persistent task ownership, supervision, more executors and optional higher-level orchestration.

### Minimum conformance cases

- Task file round-trip, quoting, empty arguments, ordered namespace operations, unknown directive rejection, option validation and no implicit shell evaluation.
- `clone` allocation followed by control-fid ID read; configuration and `start`; consistent normalized `spec`; independent status and wait readers.
- Valid and invalid namespace attachment, local/remote provider parity, namespace lifetime, revocation on existing fids, root mapping and isolation claims.
- Stdio through namespace files, including pipes and null streams; no unintended host I/O inheritance.
- Successful process result, nonzero exit, setup failure, supported and unsupported signals, forced cancellation behavior and cleanup.
- Duplicate start and spec mismatch, disconnect during start, lookup after reconnect, wait cancellation, unused-slot expiry and owner-lease expiry.
- Required file caching and hash verification, rejected unsupported materialization, shared-pool accounting and authorized cache lookup.
- Explicit selection precedence, format/interpreter detection, ambiguous executable classification, per-type options and administrative restrictions.
- Policy script ranking, invalid IDs, duplicate IDs, empty results, failure, timeout and prevention of recursive placement or bypassing hard requirements.
- A task cannot obtain access to an executor, namespace, control file or cache content merely by guessing its name or ID.

## 17. Decisions and remaining protocol work

The design direction established in discussion is:

- Run manages tasks and ordinary processes; there is no special capitalized process abstraction.
- Allocate task, namespace and execution objects using `clone`, not `new`.
- The Hyper9 namespace kernel owns namespace semantics; the executor realizes the authorized reference in its runtime. dotfs is a central part of efficient realization.
- I/O is through the namespace, with no separate stdio transport or FD mapping field in the execution specification.
- Host load and content cache are shared across executors through a node/resource-pool model.
- Executors are self-describing and support executor-specific options separately from administrative configuration and program arguments.
- Run includes configurable format dispatch and scriptable placement. Configuration comes first; `/exec/formats` is optional read-only introspection.
- 9P is the canonical executor protocol, independent of Link and ID. Isolation must be described accurately and evaluated separately from namespace composition.

Before calling this a stable v1 specification, settle:

| Topic | Remaining decision |
| --- | --- |
| H9 namespace integration | Reconcile proposed export/reference operations with the actual namespace kernel API; define attachment authentication, composition consistency and handle cleanup |
| Stdio | Finalize conventional paths, access modes, console semantics and default stream behavior |
| Task/control grammar | Freeze quoting, numeric units, canonical serialization, command framing, errors and extension/version rules |
| Executor identity/recovery | Finalize slot vs attempt lookup, admission persistence, replay retention and idempotency across crashes |
| Lease lifecycle | Define renewal timing, authority, expiry, fencing and ownership handoff |
| Capability vocabulary | Standardize executable kinds, namespace mapping/realization modes, isolation guarantees and enforceable limits |
| dotfs realization | Define cache query wire contract, unindexed/live file handling, prefetch, writable materialization and synchronization |
| Placement | Freeze candidate enumeration (especially unions), telemetry format, input/output JSON schema and option merge/eligibility rules |
| CLI/configuration | Confirm flags, task management commands, executor installation/discovery and schema-driven option parsing |
| Supervision | Define task events, monitoring, restart/backoff semantics and persistent ownership |

### Source notes

- `wanix-proc-placement.md` (November 29, 2026): original task/executor, namespace, dotfs, placement and supervision sketch. This design deliberately uses ordinary process terminology, moves host load/cache out of the executor, and replaces older allocation and stdio proposals with the later discussion's decisions.
- `Linking self-hosted Wanix servers to wanix.io.md` (November 28, 2026): Grid identity, connectivity and storage context; these responsibilities now sit primarily in Wanix ID, Wanix Link and dotfs rather than Run.
- Subsequent Wanix Grid and Wanix Run design conversation (November 30, 2026): standalone roles, Hyper9 namespace references, `clone` conventions, executor options, format resolution and script placement.

No claim is made that the proposed APIs currently exist in the repositories. Backend/platform support, H9 integration details and the remaining protocol decisions require implementation validation.
