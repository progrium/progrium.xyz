---
title: "Wanix Grid"
date: "2026-11-30"
status: draft
description: "Architecture overview of Wanix Grid, a distributed overlay operating system organized around composable namespaces."
---

*Architecture overview · Working draft · November 30, 2026*

Wanix Grid is a distributed overlay operating system. It combines the resources of personal computers, browsers, servers and cloud runtimes into a computing environment organized around composable namespaces. Programs can run where appropriate while accessing explicitly authorized resources from elsewhere in the grid.

The initial architecture is intentionally simple: one grid server coordinates a collection of nodes. The server establishes identity, discovery and connectivity; it is not a centralized operating system kernel or a mandatory scheduler. Each node can execute work, provide resources, and communicate with other nodes. A grid can consist of one machine, and local functionality remains useful without a grid connection.

## 1. Architecture at a glance

```mermaid
flowchart TB
    Phone[Mobile app: trust and administration]
    Public[Public internet] --> Edge[Cloudflare / other ingress]
    subgraph GridServer[Grid server — initial single deployment]
        ID[Wanix ID / Hankoid]
        Link[Wanix Link registry and relay]
        Gateway[Link HTTP gateway]
        DB[(Identity and coordination state)]
        Files[Optional shared dotfs roots]
        ID --- DB
        Link --- DB
        Gateway --- Link
    end
    Phone -->|login, approvals, administration| ID
    Phone -->|node and service discovery| Link
    Edge --> Gateway
    subgraph Nodes[Grid nodes]
        Desktop[Desktop / H9 node]
        Server[Server / H9 node]
        Browser[Browser node]
    end
    Desktop -. registration and credentials .-> GridServer
    Server -. registration and credentials .-> GridServer
    Browser -. registration and credentials .-> GridServer
    Desktop <-->|authorized peer services| Server
    Browser <-->|direct or relayed services| Server
    Gateway -->|private service connection| Server
```

A **grid** is an administrative and trust domain. A **node** is a participating runtime, not necessarily a physical device: a laptop daemon, home server, application process, or browser tab may each be a node. A **service** is a named endpoint exposed by a node. A **task** is managed executable work; an executor runs it as an ordinary process. A **namespace** is the composed resource environment that a program sees.

One grid normally uses one Link network. The initial server is a single point of coordination failure; nodes retain their local namespaces and task ownership. Direct peer connections may continue during a server outage within the bounds of previously established authority. Federation and highly available coordination are later work.

## 2. Component architecture

Grid integrates independently useful components rather than introducing a monolithic new runtime. The companion specifications are the source of truth for detailed interfaces and proposed protocol semantics.

| Component | Responsibility | Design reference |
| --- | --- | --- |
| **Hyper9 (H9)** | Namespace kernel, composition, authorized exports, realization primitives and isolated execution | [Hyper9](https://github.com/progrium/hyper9); namespace integration in [Run §5](/docs/wanix/run#5-hyper9-namespace-references-and-realization) |
| **Wanix Run** | Tasks, executors, binary format dispatch, placement, supervision and CLI | [Design and protocol specification](/docs/wanix/run) |
| **Wanix Link** | Registry, private transport, relay and public gateway | [Design and protocol specification](/docs/wanix/link) |
| **Wanix ID** | User and machine identity, credentials, approvals, delegated grants and revocation | [Design and protocol specification](/docs/wanix/id); implemented by extending Hankoid |
| **dotfs** | Indexed filesystem trees, content distribution, caching and synchronization | [dotfs](https://github.com/progrium/dotfs); [Run §6](/docs/wanix/run#6-dotfs-in-namespace-realization) |
| **Desktop app** | Native appliance wrapper, configuration and host filesystem integration | Sections 5–6 of this document |
| **Mobile app** | Human authentication, authorization and administration | Section 7; [ID §12](/docs/wanix/id#12-mobile-and-desktop-administration) |

```mermaid
flowchart LR
    Apps[Desktop / browser / CLI] --> Run[Wanix Run]
    Apps --> Link[Wanix Link]
    Apps --> ID[Wanix ID]
    Run --> H9[Hyper9 namespace kernel]
    Run -. remote connectivity .-> Link
    Run -. scoped authority .-> ID
    H9 --> Dotfs[dotfs and live file services]
    H9 -. remote attachment .-> Link
    Link -. identity and grants .-> ID
    Mobile[Mobile app] --> ID
    Mobile --> Link
```

These arrows represent integration contracts, not mandatory package imports. Run can work locally without Link or ID. Link can operate independently of H9 using static policies or an alternative identity provider. ID is a generic identity and authorization system that can serve applications unrelated to Grid. H9 and dotfs remain useful on their own.

Grid owns appliance packaging, service composition, configuration defaults, the integrated user experience and deployment conventions. It should not create a competing identity model, namespace kernel, service discovery mechanism or execution protocol.

### Wanix Run

Run separates task descriptions from resolved execution specifications. A task owner selects an executor explicitly, via configurable binary format rules, or using placement policy. Policies can be built-in or ordinary scripts returning a ranked list of eligible executors. Executors implement a canonical 9P protocol with `clone`, `ctl`, `status`, and `wait` interfaces; Go APIs are adapters for embedding and implementation.

Executors realize a Hyper9 namespace and launch the program in it. Native, Hyper9, WASI, Docker, SSH and browser-based executors can share namespace semantics while providing different isolation guarantees. The namespace supplies standard I/O; no independent stdio transport is required. Node-level resource pools and caches avoid double-counting resources shared by multiple executors. Supervision and higher-level cluster reconciliation are consumers of Run rather than mandatory centralized services.

See [Wanix Run](/docs/wanix/run) for task formats, executor options, namespace references, dotfs realization, placement scripts and lifecycle semantics.

### Wanix Link

Link is a named, identity-addressed service network, not a host-level VPN. Its registry manages node identities, endpoint metadata, service advertisements, leases and publication records. The transport supplies authenticated streams, with direct connections where possible and relay fallback. Tailcat is the proposed initial adapter to evaluate; Iroh is an alternative. Neither defines Link's public API. Browser nodes may use relay-based connectivity where necessary. Discoverable metadata must not contain transport secrets.

Public ingress is distinct from private connectivity. Link's gateway forwards requests to explicitly published HTTP services using private Link connections. Existing ingress infrastructure supplies public DNS and TLS. Link does not perform scheduling or maintain an inventory of executor load.

See [Wanix Link](/docs/wanix/link) for registry, addressing, transport, tickets, relay and gateway contracts.

### Wanix ID

ID extends Hankoid and Hanko rather than introducing a second account system. Human users, machines, user device sessions and trusted approval devices have distinct identities or credentials. Machines authenticate as themselves and do not inherit their owners' rights. Machine enrollment uses key-based registration with human approval; the Phase 1 machine identity spec (not yet published) remains the detailed implementation reference.

The generic approval engine evaluates a request, optionally obtains human approval and permits issuance of scoped, bounded authority. Backchannel human authentication (CIBA) and authorization of agent operations are separate. A credential broker, inspired by factotum, can obtain credentials for specific resources without handing long-lived secrets to tasks.

See [Wanix ID](/docs/wanix/id) for enrollment, approvals, signed mobile decisions, grants, resource-server enforcement, recovery and implementation phases. The public name Wanix ID does not require renaming the Hankoid repository.

## 3. Grid server and deployment

The server initially packages Wanix ID, the Link registry and relay, and an optional Link gateway together. Hanko and its PostgreSQL database may be co-located or externally hosted. Shared dotfs storage is optional. A server may also run ordinary node services and executors, but being the grid server is not itself an execution capability.

The intended default is an appliance whose portable services run in H9, whether started through a desktop application or deployed headlessly. Platform-specific networking, drivers, keystores and ingress connectors remain adapters at the appropriate boundary. A hosted deployment can choose different storage and infrastructure implementations without changing the client contracts.

| Deployment | Shape |
| --- | --- |
| Local | Desktop or CLI runs H9, namespaces and Run; no remote grid required |
| Personal self-hosted | One machine runs the server and optionally a node; other devices join it |
| Hosted | `wanix.io` operates Grid infrastructure and optional shared storage |
| Hybrid | Self-hosted or hosted coordination; independently owned nodes and storage provide the resources |

A hosted grid may publish services at `*.wanix.link`. A self-hosted grid may use its own domain and Cloudflare Tunnel, Tailscale Funnel (subject to its hostname constraints), or other ingress infrastructure. The Link gateway resolves each authorized public hostname to a private service; no custom public tunneling protocol is necessary. A node can also use an external ingress connector directly, independent of Grid publication.

```mermaid
flowchart LR
    Internet[Public HTTP client] --> CF[DNS / TLS / Cloudflare edge]
    CF --> Tunnel[Existing tunnel]
    Tunnel --> Gateway[Link gateway]
    Gateway -. resolve publication .-> Registry[Link registry]
    Gateway -->|authorized private dial| App[Node HTTP service]
```

Do not conflate public exposure with private membership. The public gateway does not grant access to other services on a node, and private discovery does not grant permission to connect or attach to a resource.

## 4. Grid node

A typical native node runs H9, a Link client, a Run task manager, one or more executors, namespace services and local content caching. Nodes advertise named services through Link rather than publishing all resources automatically. A browser node can expose a much smaller set of capabilities and may be ephemeral.

A useful conceptual management namespace is:

```text
/ns/clone           Hyper9 namespace allocation and export management
/task/clone         Run task allocation
/exec/              Executor instances and capability information
/node/              Resource-pool capacity and utilization
/n/<node>/          Explicit mounts of authorized remote services
```

This is a proposed integrated layout, not a new protocol. See the Run specification for the detailed filesystem contracts. Link's optional 9P registry projection can help discover services, but it is not itself a mount of every registered node. A node remains authoritative for its executors, namespace exports and resource access. Discovery and load should not be merged into one central inventory.

A node uses its registered identity and transport credentials to connect to peers. Services authenticate and authorize each attachment or operation independently. Namespace references identify a provider and export; they are not bearer credentials. A remote executor realizes the authorized namespace using H9 and dotfs, borrowing executor-local devices where explicitly allowed.

## 5. Desktop app

The desktop app is a small native appliance wrapper for macOS, Windows and Linux, broadly similar to Tailscale's menu bar or system tray experience. It does not need to implement the distributed operating system itself. Most portable services run inside H9; the wrapper provides the necessary host-specific integration and configuration.

```mermaid
flowchart TD
    Tray[Native tray / menu bar / settings] --> Control[Restricted local control interface]
    CLI[CLI] --> Control
    Control --> Lifecycle[Host service supervisor and permissions]
    Lifecycle --> Node[H9: node services]
    Lifecycle --> Server[H9: optional grid server services]
    Broker[Host filesystem broker / adapters] <-->|scoped mounts and imports| Node
    Keychain[Host keystore] --> Lifecycle
```

The same installation can operate as a node, a grid server, or both. A background service persists independently of the UI. Headless installs expose equivalent configuration and lifecycle controls. A portable management UI served from within H9 and displayed in a native webview is an option, not a requirement.

The initial desktop experience should concentrate on a small set of operations:

- Join, create, switch or disconnect from a grid; show the current node identity, status and connection mode.
- Choose whether the machine contributes execution, storage or other exported services; configure executor instances and resource limits.
- Manage mounted filesystems, host import/export bindings, and their granted access modes.
- Inspect local tasks, services, publications and connection failures; explicitly stop or restart the background service.
- Show enrollment and approval requests, including matching codes where needed; refer sensitive decisions to the trusted mobile app.

A possible tray layout:

```text
Wanix Grid                       Connected
  Personal grid                  wanix.io
  My node                        laptop
  Nodes…
  Executors and resources…
  Mounts and bindings…
  Running tasks…
  Settings…
  -------------------------------
  Join a grid… / Create a grid…
  Disconnect
  Quit interface / Stop service
```

Quitting the interface, disconnecting from the grid, and stopping the runtime have different consequences. The UI should make these explicit, especially where mounts or background tasks are active.

## 6. Native filesystem integration and host security

The desktop installation includes host-specific filesystem support for mounting 9P endpoints at ordinary host paths, plus a portable `wanix bind` command inspired by Plan 9. This feature should also work independently of Grid membership. Users can compose filesystems across local and remote resources using their existing editor, terminal and native applications.

The design centralizes the runtime's persistent files and mount views into one managed tree or a small number of controlled trees. For example:

```text
~/.wanix/
    home/        User-facing managed files
    store/       Persistent dotfs data
    cache/       Shared content cache
    config/      Runtime and node configuration
    mnt/         Explicitly imported resources
    cloud/       Optional mounted shared roots
```

This layout is illustrative. Private keys and privileged control state require separate protection and must not automatically be visible in exported or task namespaces.

```mermaid
flowchart LR
    Native[Native applications and host paths] <-->|mount / bind| Broker[Privileged filesystem broker]
    subgraph Outer[Outer host sandbox]
        Tree[Managed storage tree]
        subgraph Inner[H9 task boundary]
            NS[Composed namespace]
            Task[Isolated program]
            NS --> Task
        end
        Tree --> NS
    end
    Broker <-->|explicitly authorized views| Tree
    Remote[Remote 9P resources] --> Broker
```

The privileged filesystem broker mediates requests that cross the host boundary. It should be separate from the sandboxed runtime, with a narrow interface and explicit grants for each source, target and access mode. The host sandbox limits H9 to its managed storage and approved resources. Within H9, task-specific namespaces constrain what individual programs receive. Enforcement by the relevant executor is separate: weakly isolated native executors cannot claim confinement merely because they present the same namespace.

```sh
# Expose managed files where native applications expect them.
wanix bind ~/.wanix/home/projects ~/Projects

# Import a host directory into the managed tree, read-only.
wanix bind --ro ~/Documents ~/.wanix/mnt/documents

# Mount an authorized remote service (illustrative root selection).
wanix mount grid!build1!9p ~/Remote
```

Bindings expose another view rather than copying files. Linux bind mounts, mount namespaces and native 9P/FUSE, macOS filesystem extensions or user-space adapters, and Windows filesystem providers may differ considerably. The initial cross-platform contract should promise only the semantics actually supported: mounting, controlled path bindings and explicit grants. Ordered union bindings and process-private host namespaces remain design targets. A mount is not a sandbox, and remote ID approval alone cannot bypass operating-system permission checks. Revocation must address active handles and independent copies honestly.

## 7. Mobile app

The mobile app is the human trust and administration console. A user signs into their grid using ID, then separately enrolls the phone as a trusted approval device. The phone is not required to be a compute node. It may become one later under a separate node identity and registration.

The app supports:

| View | Core functionality | Authority/source |
| --- | --- | --- |
| Account / grid | Sign in, select issuer, see account and security state | ID |
| Approvals | Review and approve or deny pending requests; match codes, verify user presence | ID |
| Nodes | List registered nodes, online/offline status, advertised services and publications | Link |
| Security | Enrolled machines, trusted devices, active grants, revocation and recovery | ID |
| Activity | Review authentication and authorization history; relevant node events | ID and Link |

The app should support a foreground connection or refresh from the outset. Push notifications may later wake the app when it is closed. They are a delivery hint, not proof of an approval. The app fetches the authoritative request from the correct grid, displays the requester, resource, action, scope, duration and any matching code, obtains local user verification according to policy, then signs a decision bound to that request. The phone's protected approval key is distinct from its login session.

```mermaid
sequenceDiagram
    participant R as CLI / desktop / agent
    participant I as Wanix ID
    participant M as Mobile app
    participant S as Resource server
    R->>I: Authenticate and submit scoped request
    I->>I: Evaluate policy
    I-->>M: Notification or foreground event
    M->>I: Fetch authoritative request
    M->>M: Review and verify user
    M->>I: Signed approve / deny decision
    I-->>R: Decision#59; redeem approved grant
    R->>S: Present scoped credential
    S->>S: Enforce action, scope, expiry and revocation
```

For example, a coding agent on `build1` requests permission to write `/outputs/build-42` for 15 minutes. The user sees the actual requester and requested operation, approves it on the phone, and the agent receives only the corresponding authority. This is not a login as the user. Other common flows include approving a new machine, a CLI sign-in, remote administration and service publication. Host filesystem imports additionally require local host policy and consent.

The app is deliberately a trust console first; it does not need a complete distributed desktop or task editor. Foreground approvals let self-hosted grids operate without a Wanix-operated notification service. Remote mobile push may require APNs/FCM or a shared notification broker; the broker must not control authority or receive reusable approval credentials. Recovery from a lost phone and additional trusted devices belong to the ID lifecycle, not to Link membership.

## 8. Storage, namespaces and data locality

Storage is provided by ordinary filesystem services accessible through the namespace. dotfs makes those trees efficient to distribute and synchronize: indexes carry metadata and BLAKE3 hashes, content can be fetched on demand and cached across executors, and event streams plus staged/version-conditional commits support updates. Live 9P services remain essential for pipes, devices and dynamic resources.

A shared root may be hosted by the grid server, another node or an external implementation. The earlier hosted proposal uses Durable Objects and R2, while local dotfs uses filesystem-backed storage and SQLite. These are deployment choices behind the common protocol, not requirements for Grid. Encryption, content-cache authorization and storage durability must be evaluated per implementation. Hash knowledge alone does not authorize file access.

Run can place work near cached content or required devices, without a separate image registry or a universal container format. A required-file directive can ensure critical files are present and verified before execution. Materialized writable trees require explicit synchronization and conflict semantics; they must not be mistaken for live remote mounts.

## 9. An integrated workflow

Consider a laptop, a GPU server named `build1`, and a phone enrolled as a trusted device. The user wants to run a build or inference job remotely while retaining access to local project files.

1. Install the desktop app on the laptop and node software on `build1`. Create a grid or join an existing one. ID enrolls each persistent machine; Link registers the nodes and advertises permitted services.
2. Import a project directory through the desktop filesystem broker and compose a task namespace. Bind only the relevant source, outputs and required resources. Publish a scoped namespace export for the chosen executor.
3. Run selects an executor by explicit choice, format dispatch or placement policy. It can prefer `build1` when it offers the right binary format, GPU, isolation and cached data. The task owner retains control of the task and its lifecycle.
4. Link resolves and connects to the target service using the appropriate authority. The executor realizes the Hyper9 namespace, using local device resources and dotfs caching where available, and starts the program. If a new permission is needed, ID can request a scoped approval from the phone.
5. Output is written through the task namespace to authorized persistent storage. The task manager receives the result; the desktop can expose the output via a host binding. A long-lived HTTP service could additionally be published through Link's gateway, subject to policy.

Illustrative CLI:

```sh
wanix link join https://grid.example.com --name laptop
wanix link up
wanix link ls

# After mounting the remote executor service and granting source access:
wanix run -x /n/build1/exec/h9 --bind "$PWD:/src:ro" make all

# Publish a named HTTP service only if authorized.
wanix link publish build1!web --name myapp
```

The CLI examples across the component specs are provisional. This overview uses their conventions rather than introducing a separate Grid command grammar.

## 10. Trust, failure and operational boundaries

Grid membership is not blanket authority. Keep these checks separate: identity issuance by ID; service discovery and connection admission by Link; filesystem export checks by Hyper9 or the relevant file server; execution admission and isolation by Run executors; and native filesystem grants by the host broker. A compromised executor can read resources legitimately exported to it, regardless of isolation applied to its processes. Do not export more than it needs.

| Failure | Intended initial behavior |
| --- | --- |
| Grid server unavailable | Local operation and valid direct sessions may continue. Fresh discovery, enrollment, approval, relay and gateway operations may fail. |
| Node disappears | Presence expires and connections fail; durable task owners may recover or restart eligible work. Loss of contact is not proof of termination. |
| Grant or device revoked | Reject new uses and invalidate active sessions as required by the resource contract. Enforce expiry even during disconnection. |
| Browser closes | Ephemeral resources and locally owned tasks may disappear. Durable work needs a surviving owner and namespace. |
| Host runtime compromised | Outer sandbox and explicit broker permissions limit host access; weakly isolated executors require distinct policy. |
| Phone lost | Recover through configured ID recovery methods; revoke the authenticator and review related sessions and grants. |

Back up server configuration, database and signing keys. Recovery must not silently restore revoked authority. Audit administrative decisions, but do not log secrets or reusable credentials. Task submission and recovery need idempotency, leases and conservative handling of ambiguous outcomes. Higher-level supervision and replicated reconciliation are built on the task and service interfaces; Grid v1 does not promise transparent process migration or exactly-once effects.

## 11. Implementation strategy

The component boundaries are intended to allow concurrent work. Their detailed milestones and conformance tests are in the companion specs; Grid should add cross-component integration tests rather than duplicate those suites.

| Workstream | First integration deliverable |
| --- | --- |
| Hyper9 / filesystem | Export and attach namespaces, native realization and managed-tree host mediation |
| Run | Local native/H9/WASI execution, task grammar, executor protocol and conformance tests |
| Link | Authenticated registry, service dialing, transport evaluation, relay fallback and gateway |
| ID / Hankoid | Machine enrollment and generic approvals as independent foundations; trusted devices and grants follow |
| dotfs | Indexed mounts, shared content cache, verified required-file realization |
| Desktop | Local appliance lifecycle and configuration UI; filesystem import/export controls |
| Mobile | Native login, node and security views, foreground approval UI against mock then live APIs |

A practical integration sequence (proposed, not a commitment to serialize development):

- **Local appliance:** install a native wrapper, run H9 and Run, compose a namespace and mount it on the host. Validate the outer sandbox and broker.
- **Private grid:** start one ID/Link server, enroll two nodes, discover a service and attach an authorized remote namespace. Use test credentials where necessary until the ID machine profile is ready.
- **Distributed work:** run a task on a remote executor with a realized namespace, shared dotfs cache and durable output. Exercise leases and failure recovery.
- **Human authorization:** enroll a phone, approve a bounded agent request and verify active grant expiry/revocation. Add push separately from foreground approvals.
- **Public services:** configure a gateway and existing public ingress; publish and revoke a selected HTTP service. Hosted `wanix.io` and self-hosted deployments use the same interfaces.

The minimum integration tests should cover ordinary local operation with no grid, node join and removal, authorized private dialing, denied namespace attachment, remote execution with verified content, a host import that cannot escape its approved tree, human-approved limited access, revocation of active access, and public publication limited to its intended service. Exercise grid-server failure and ambiguous remote task outcomes rather than assuming reliable connectivity.

## 12. Decisions and open questions

The established direction is a single initial grid server, distributed execution, H9 as the namespace kernel and portable runtime, 9P resource interfaces, independently usable Run/Link/ID components, a small desktop appliance with native filesystem integration, and a mobile trust console. The detailed specs remain working drafts.

Grid-level questions still to resolve:

- The exact native packaging, lifecycle, sandbox mechanism and filesystem adapter for each supported desktop OS; what portable `bind` semantics can be guaranteed.
- The local control API and configuration/state layout shared by desktop UI and headless deployments.
- The hosted service/account topology, storage ownership and `wanix.link` hostname policy, including abuse controls and revocation.
- The mobile app distribution and notification broker model for independently self-hosted grids; trusted-device bootstrap and recovery UX.
- The initial supported executor set, transport adapter and browser capabilities, subject to implementation validation.
- The concrete credential broker and attachment authentication integrations across Link, Run, Hyper9 and dotfs. Neither a new namespace kernel nor a shared secret-bearing discovery directory is implied.
- Whether and how to support multiple grids in the integrated app, highly available coordination, and durable task ownership across server failures. Link's separately configured networks do not imply federation.

The document intentionally does not freeze platform APIs, transport wire formats, protocol grammar or credential profiles. Refer to the corresponding component specifications for their proposed details and remaining decisions.

## Companion documents and design inputs

- [Wanix Run — Design and Protocol Specification](/docs/wanix/run)
- [Wanix Link — Design and Protocol Specification](/docs/wanix/link)
- [Wanix ID — Design and Protocol Specification](/docs/wanix/id)
- Hankoid Phase 1 — Machine Identity and Enrollment (not yet published)
- Earlier Grid architecture and product design (not published) — original desktop, mobile and host integration sketches; this overview supersedes the earlier component organization.
- Original notes: *Linking self-hosted Wanix servers to wanix.io* (November 28) and *Tasks and where they run in a rebuilt Wanix* (November 29). The later companion specs take precedence over early protocol and naming sketches.
