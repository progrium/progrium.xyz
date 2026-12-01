---
title: "Wanix ID"
date: "2026-11-30"
status: draft
description: "Architecture and protocol specification for Wanix ID, a self-hostable identity, credential and authorization service built on Hankoid."
---

*Architecture and protocol specification · Working draft · November 30, 2026*

Wanix ID is a self-hostable identity, credential and authorization service. It gives humans, machines and applications independent identities; provides a mechanism to request additional authority; and allows people to approve sensitive actions from trusted devices. It is the identity component of Wanix Grid, but is intended to be useful without Grid, Link, Run or Hyper9.

Hankoid is the implementation foundation. The name Wanix ID describes the component's role in the larger system; it does not require renaming the Hankoid repository, package names or existing OAuth endpoints. The design extends rather than replaces Hanko-backed account management and Hankoid's existing OIDC provider.

This document consolidates the Grid discussions, `hankoid-machine-identity.md`, `wanix-link.md` and `wanix-run.md`. The machine identity document remains the detailed Phase 1 contract. Subsequent protocols in this document are proposed, not implemented or frozen. Existing implementation claims are based on the earlier review of public Hankoid documentation, not a fresh source-code audit.

## 1. Goals and boundaries

- Humans authenticate with their existing accounts and passkeys. Nonhuman principals authenticate with their own keys rather than inheriting human credentials.
- Headless clients can enroll with human consent and operate without a browser session or stored user password.
- Applications, machines and agents can request narrowly scoped, short-lived additional authority. Policy may grant it automatically, deny it, or require a human decision.
- A native mobile app acts as a trusted authentication and approval device, as well as an administrative console. The app works while open without push delivery; platform push services provide optional background notification.
- Resource servers enforce their own authorization using ID-issued credentials, local policy and current resource state. ID is not a proxy on every request.
- The server is embeddable or deployable independently; clients and resource servers integrate through OAuth/OIDC and small documented extension APIs.
- One server and database are sufficient initially. A self-hosted identity authority does not require a wanix.io account or a central Wanix service.

Non-goals: a new password or passkey system, a general secrets vault, a device management/attestation platform, a global identity federation, a network relay, a node registry, a scheduler, and a universal policy language. ID does not know the topology of a Grid, the implementation of a filesystem, or how an executor starts a process. Live resource authority is distinct from human ownership, account login and network membership.

### Existing foundation and proposed work

| Area | Documented Hankoid foundation | ID extension |
| --- | --- | --- |
| Human identity | Hanko accounts, passkeys, sessions, organization/role rules | Native-client integration, optional upstream OIDC |
| OAuth/OIDC | Authorization code/PKCE, configured clients/resources, issuer metadata | Human-approved dynamic machine clients, CIBA poll mode |
| Device flow | Browser confirmation, code polling, persistent device sessions | Shared approval engine; keep existing user-device semantics |
| Credentials | Resource-specific tokens, rotating refresh tokens, credential helper | Machine assertions, temporary grants, optional DPoP |
| Resource enforcement | Introspection, device revocation feed, authenticated 9P WebSocket gateway | Typed principals, grant revocation, active-session expiry |
| Human approvals | Device authorization confirmation | Generic request and decision lifecycle, signed mobile approvals |
| Administration | Account/device management | Machines, trusted authenticators, pending requests, grants, audit |

## 2. Architecture

```mermaid
flowchart TD
    Human[Human / browser] --> Hanko[Hanko accounts and passkeys]
    Phone[Trusted mobile app] <-->|authenticated API / signed decisions| ID
    App[CLI / machine / agent] <-->|OAuth and approval APIs| ID
    subgraph Authority[Wanix ID / Hankoid]
        ID[OIDC and credential endpoints]
        ID --> Policy[Policy / enrollment / approval engine]
        Policy --> State[(PostgreSQL)]
        ID --> Keys[Issuer signing keys]
        Policy --> Notify[Notification delivery adapter]
        Hanko --> ID
    end
    Notify -. wake-up only .-> Phone
    App -->|scoped access token| RS[Resource server]
    ID -. JWKS / introspection / revocation .-> RS
```

ID has three surfaces: standard OAuth/OIDC endpoints; management and approval APIs; resource verification and revocation interfaces. The mobile and desktop UI are consumers, not privileged implementations of authorization policy. The issuer holds signing keys; the client holds its machine or authenticator private keys. Notification services are not trust authorities.

| Component | Responsibility |
| --- | --- |
| Wanix ID / Hankoid | Identity, enrollment, credentials, approvals, grants and revocation |
| Wanix Link | Node registration, transport-key binding, service admission, connection tickets, relaying, publication |
| Wanix Run | Task ownership, executor admission, placement, supervision |
| Hyper9 | Namespace composition, export, attachment and isolation |
| dotfs | Filesystem operations, roots, synchronization and content storage |
| Mobile app | Human interaction, trusted device proof, approval decisions, administration |

A Grid server can embed ID and Link together. Their audiences, databases/logical state and authorization decisions must remain distinct. No Grid-specific dependency is necessary in the identity implementation.

## 3. Principals, clients and credentials

A principal is identified by `(iss, sub)`, not by a display name, email address, transport key or local database ID alone. The issuer is the security boundary. One deployment may host multiple administrative domains via policy; cross-issuer federation is not implied.

| Object | Meaning | Authentication / authority |
| --- | --- | --- |
| User | Human account backed by Hanko | Passkey/session; OIDC user tokens |
| OAuth client | Registered application that initiates a flow | Public client + PKCE or confidential client authentication |
| User device session | Existing Hankoid device grant (`did`) | User identity and its authorized scopes |
| Machine | Independent key-bearing principal, `machine:<uuid>` | `private_key_jwt`, client credentials |
| Agent | Application or automation acting independently or under delegation | Initially a machine principal with an agent enrollment profile |
| Trusted authenticator | Registered approval key on a device, owned by a user | Signed decision; does not itself grant resource access |
| Resource | Registered token audience and authorization semantics | Resource-specific validation and enforcement |
| Grant | Revocable authorization record permitting a principal to exercise specified authority | Allows issuance of bounded credentials, not a login session |

A machine has an owner, but ownership does not imply access to all of the owner's files, nodes or services. An agent should normally act as itself; it need not be a special new principal type in v1. Distinguish the beneficiary of an operation, the requester, the human approver and the actual actor executing it. Never turn approval of a machine operation into a user ID token.

A phone can hold several independent relationships with the same issuer: a native user session, a trusted authenticator registration, and optionally a separate machine registration if it participates in a Grid. Revoking one has defined consequences for the others; merely installing the app creates no machine or authenticator authority.

### Key separation

| Key / credential | Purpose | Storage |
| --- | --- | --- |
| Issuer signing key | Sign access/ID tokens | Server-side protected keystore |
| User passkey | Authenticate human | Hanko/WebAuthn ecosystem |
| Machine key | Authenticate machine to issuer | Machine-local protected store |
| Trusted-device approval key | Sign a human's decision | Platform keystore, user verification when supported |
| Transport key | Authenticate encrypted peer connections | Link, not ID |
| Access token | Bounded authority for one resource | Broker/client memory or protected cache |
| Refresh token | Renew a user/client grant where applicable | Restricted client store; rotation and replay detection |

Do not reuse signing keys across protocols. In particular, machine authentication keys and Link transport keys should remain separate, with Link establishing the association after enrollment. A `private_key_jwt` assertion authenticates the client at issuance; it does not automatically sender-constrain the resulting bearer access token.

## 4. Human authentication and native applications

Retain the existing Hanko login, OIDC authorization code flow and PKCE, and browser-approved device authorization grant. Native apps are registered public clients (no embedded shared secret), use an external system browser and PKCE S256, verify state/nonce/issuer as appropriate, and use a registered app-claimed HTTPS redirect or another supported native redirect mechanism. Protect refresh tokens using the platform credential store. Do not use embedded browser views to collect user credentials.

Desktop and CLI clients can use device authorization if a system browser is unavailable. The mobile app can authenticate through normal OIDC without being a trusted approval device. Trust registration is a separate elevated operation (§7).

```sh
# Existing Hankoid-style login; illustrative integrated aliases below.
wanix id login --issuer https://auth.example.com/oidc
wanix id whoami
wanix id logout
```

Logout ends the relevant user session; it does not revoke independently enrolled machines. Distinguish local forget, session logout, device revocation, authenticator revocation and machine unlink. All must be explicit in the UI.

A future deployment may support upstream OIDC providers (for example, allowing a self-hosted server to accept login from wanix.io). Key upstream account mappings by verified `(iss, sub)`, not email; do not automatically trust arbitrary tokens issued to another application. Define explicit account-linking and administrative assignment policy. Upstream sign-in is separate from machine enrollment and does not establish trust in another Grid.

## 5. Machine identity and enrollment (Phase 1)

The detailed normative working proposal is `hankoid-machine-identity.md`. Keep its endpoint names, claim profile, key and permission semantics, and compatibility guarantees. The following is an overview for integration planning, not a competing enrollment protocol.

```mermaid
sequenceDiagram
    participant M as Machine
    participant I as ID
    participant H as Human browser
    M->>M: Generate and persist Ed25519 key
    M->>I: POST machine_enrollment (profile, JWK, permissions)
    I-->>M: Enrollment code + user code + URL
    H->>I: Sign in#59; review name, fingerprint, requested permissions
    H->>I: Approve subset (or deny)
    M->>I: POST machine_enrollment/poll (code + fresh signed proof)
    I-->>M: machine ID and client ID
    M->>I: OAuth client_credentials + private_key_jwt
    I-->>M: Short-lived resource-specific access token
```

The enrollment profile is operator configuration and constrains eligibility, approved resource/scope pairs and quotas. Human approval cannot grant permissions outside the profile. A machine record persists across reboots and user logout. The owner can revoke it; revocation is terminal. Revoked keys cannot be reused. Phase 1 key replacement is re-enrollment, not an in-place rotation protocol.

Use the existing device authorization UI and code generator, but separate machine enrollment endpoints from RFC 8628 token redemption. Proof of possession at enrollment redemption binds the public key to the approved request. Machine client assertions use EdDSA, a registered JWK thumbprint, exact token endpoint audience, short validity and single-use `jti`. Both polling proofs and client assertions have durable replay protection.

```yaml
# Proposed additions to Hankoid config (from the Phase 1 spec).
oidc:
  store: postgres
  machines:
    enabled: true
    profiles:
      - id: node
        name: Compute node
        access: {organization: staff}
        resources:
          registry: [register]
          relay: [connect]
        max_per_user: 20
    enrollment_ttl: 10m
    assertion_ttl: 60s
    access_token_ttl: 5m
  resources:
    - id: registry
      audience: https://grid.example.com/registry
      allow_machines: true
    - id: relay
      audience: wss://grid.example.com/relay
      allow_machines: true
```

```sh
hankoid machine enroll --issuer https://auth.example.com/oidc \
  --profile node --name build1 \
  --permission registry:register --permission relay:connect
hankoid machine token --issuer https://auth.example.com/oidc --name build1 \
  --resource https://grid.example.com/registry --scope register
hankoid machine unlink --issuer https://auth.example.com/oidc --name build1
```

After successful enrollment the machine is a dynamically registered confidential client, restricted to `client_credentials` and `private_key_jwt`. It receives neither ID nor refresh tokens. It authenticates repeatedly using its own private key. No arbitrary dynamic OAuth client registration endpoint is required.

Example machine access token claims (illustrative; standard timestamps and token ID also required):

```json
{
  "iss": "https://auth.example.com/oidc",
  "sub": "machine:018f0a00-0000-7000-8000-000000000001",
  "client_id": "machine:018f0a00-0000-7000-8000-000000000001",
  "principal_type": "machine",
  "aud": "https://grid.example.com/registry",
  "scope": "register",
  "iat": 1796032800,
  "exp": 1796033100,
  "jti": "m-example-01"
}
```

Resource acceptance is opt-in. Existing user/device token meanings, `did`, routes and refresh behavior remain unchanged. Effective machine authority is the intersection of approved permissions, current profile, resource opt-in and current eligibility. Ownership is not a token claim that resource servers may use to infer unrestricted user authority.

## 6. Generic approval lifecycle (Phase 2)

Approval is a mechanism for obtaining a human decision on an immutable request. It is independent of how the requester authenticated and independent of the channel through which the human receives the prompt. Machine enrollment may eventually reuse the engine internally without changing its public API. Existing browser approval is the first decision channel; the mobile app is another.

The engine handles request persistence, authorized approver selection, delivery, expiration, decision verification, single completion, and audit. The consumer (enrollment, CIBA or grant service) interprets the decision and performs its own final authorization checks. Do not let an arbitrary client create a request of a privileged type or select an unrelated user as approver.

### Request types

| Type | What is approved | Completion |
| --- | --- | --- |
| `machine_enrollment` | Registration of key and scoped profile permissions | Existing enrollment redemption |
| `user_authentication` | Login to a registered client under a specified context | OAuth/OIDC token issuance |
| `resource_grant` | Temporary resource/action authority for an identified principal | Grant issuance and token redemption |
| `admin_operation` | One specific privileged action, optionally resource-mediated | Resource verifies grant and executes action |

A request type is registered by trusted server code or operator configuration. Typed fields have validation, a canonical serialization and a trusted UI renderer; a requester-supplied reason is explanatory text, not authorization policy. Resource descriptors should contain stable identifiers and, where relevant, expected object versions/generations. A friendly path or label is not sufficient when objects can be renamed or replaced.

### Example request

The public entry point for general resource requests is `POST /oidc/authorization_requests`. Other flows use their own standard or Phase 1 endpoints. The caller authenticates with its currently permitted credentials for the request API; the actor is derived from those credentials, not from a field supplied by the caller.

```http
POST /oidc/authorization_requests HTTP/1.1
Host: auth.example.com
Authorization: Bearer <request-api-token>
Idempotency-Key: build-42-output-access
Content-Type: application/json
```

```json
{
  "type": "resource_grant",
  "resource": "https://files.example.com/api",
  "authorization_details": [
    {
      "type": "filesystem_access",
      "root_id": "root-projects",
      "path": "/outputs/build-42",
      "actions": ["read", "write"]
    }
  ],
  "duration_seconds": 900,
  "reason": "Write build artifacts",
  "context": {"task_id": "build-42"}
}
```

`authorization_details` follows the structured authorization model of RFC 9396; the `filesystem_access` type and request endpoint are proposed ID extensions, not standardized by that RFC. Resource ownership and allowed scope are determined server-side. The server validates the requested detail schema, rejects unknown fields for the registered type, checks current request eligibility and calculates the eligible approvers. A request for expanded authority is itself a controlled operation with per-principal and per-approver rate limits.

Response (202 if pending, 201 if immediately authorized):

```json
{
  "id": "ar_01",
  "state": "pending",
  "revision": 1,
  "expires_in": 300,
  "interval": 3,
  "binding_message": "274 816"
}
```

Request ID is opaque and not a secret or credential. Only the requester, eligible approvers, authorized service consumer and authorized administrators can see the appropriate fields. The optional server-generated binding message appears on the initiating client and the trusted device; high-risk requests can require number matching or entry from the initiating device. Rate-limit guesses. The approval page must show issuer, verified requester, actual resource, requested actions/duration and any decision constraints. Do not infer authorization from notification content or user presence alone.

### State model

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> approved: eligible decision / auto-policy
    pending --> denied: decision / policy
    pending --> expired: deadline
    pending --> cancelled: requester / operator
    approved --> completed: final authorization + redemption
    approved --> expired: unused past deadline
    approved --> cancelled: policy changed / requester cancelled
    completed --> [*]
    denied --> [*]
    expired --> [*]
    cancelled --> [*]
```

Request validity, redemption validity and the resulting grant's lifetime are separate clocks. Suggested defaults: 5-minute request lifetime, 60-second challenge lifetime, 5-minute redemption window capped by the request deadline, 15-minute maximum interactive grant unless policy specifies otherwise. A grant can expire or be revoked independently after completion; the approval history does not change retroactively.

All transitions use transactional compare-and-set. An approved request is not an access token. Completion must recheck principal status, approver authority, current policy and resource constraints. Approved details cannot expand beyond the request; a narrowed approval is persisted and included in the decision proof. The first valid terminal decision wins in v1 (multi-party quorum is deferred). Retries of the same action return the already recorded outcome, without producing additional grants or extending deadlines. A reused idempotency key with a different payload fails.

### Requester and approver API

| Method and path | Role / effect |
| --- | --- |
| `POST /oidc/authorization_requests` | Authorized requester; create grant request |
| `GET /oidc/authorization_requests/{id}` | Requester or authorized participant; state and permitted details |
| `POST /oidc/authorization_requests/{id}/cancel` | Requester/operator; cancel an unused request |
| `GET /account/api/approvals` | User; list eligible pending/history requests |
| `GET /account/api/approvals/events` | User; event stream / resnapshot |
| `GET /account/api/approvals/{id}` | Eligible approver; trusted normalized display data |
| `POST /account/api/approvals/{id}/challenge` | Eligible approver; fresh device-bound decision challenge |
| `POST /account/api/approvals/{id}/decision` | Eligible approver; signed mobile or authenticated browser decision |

All extension endpoints use HTTPS. Browser mutations use existing CSRF protections; native clients use audience-restricted access tokens and, for trusted decisions, a registered key. Return stable error codes `authorization_pending`, `access_denied`, `expired_request`, `conflict`, `invalid_proof`, `insufficient_scope`, `rate_limited`, `policy_changed`. Hide unauthorized object existence. A notification or event signals a state change; authoritative state comes from the API. Polling uses server-provided minimum intervals; SSE reconnects use opaque cursors and consistent snapshots.

## 7. Trusted mobile devices (Phase 3)

The mobile application is a trusted human interface, not a machine master key. Native OIDC login authenticates the user initially. A separate enrollment ceremony associates a key with the user and grants it approval capabilities. Device trust is per issuer; the app can connect to multiple grids/issuers without merging their trust domains.

### Enrollment

1. User signs into the app via OIDC and PKCE.
2. App generates a fresh approval key in the platform keystore. Prefer nonexportable keys with OS-mediated user verification; support ES256 for platform hardware keystores, independently of Phase 1 Ed25519 machines.
3. ID issues a one-time registration challenge bound to the session, issuer, key and requested trust capabilities. App proves possession and identifies its key by RFC 7638 thumbprint.
4. Require fresh high-assurance user authentication using the existing account/passkey channel, or an already trusted authenticator with explicit policy permission to add another. Do not allow a stolen bearer session to enroll an authenticator silently.
5. Persist authenticator ID, user ID, public key, capabilities, verification assurance, device label, registration/last-use times and revocation status. Register optional notification subscription separately.

The first authenticator bootstrap relies on Hanko account authentication; losing the last phone must not permanently lock the user out. Recovery uses a deliberately configured account recovery procedure or existing passkey, with explicit alerts and audit. An ordinary app login or push-token possession alone cannot recover trusted-device authority. Revoking an authenticator disables it for future decisions; revoke any associated native session separately or as part of the lost-device action. Decide policy for already-issued grants explicitly; default lost-device response revokes outstanding grants approved by the device pending review.

### Signed decisions

An approval signature must cover the action, not merely prove that the phone is online. Proposed wire profile: compact JWS with `typ: wanix-approval+jwt`, registered authenticator `kid` and allowlisted signature algorithm. Server sends the exact challenge-bound decision data to be signed; the device displays the normalized immutable request, checks the hash/context against the display and signs only after the required user verification. Canonical request/decision encoding uses RFC 8785 JSON canonicalization, with a strict schema, no duplicate keys and bounded sizes. Hashes use SHA-256 encoded as base64url.

Illustrative signed payload:

```json
{
  "iss": "authenticator:phone_01",
  "aud": "https://auth.example.com/account/api/approvals/ar_01/decision",
  "sub": "user_01",
  "request_id": "ar_01",
  "request_revision": 1,
  "request_hash": "<hash of immutable request>",
  "decision": "approve",
  "decision_hash": "<hash of exact approved details and duration>",
  "nonce": "<single-use server challenge>",
  "iat": 1796032800,
  "exp": 1796032860,
  "jti": "<random assertion id>"
}
```

Verify exact issuer context, endpoint audience, authenticated user, registered key, active trust capabilities, eligible approver, request hash/revision, decision details, freshness and nonce consumption. Atomically commit the decision and consume the challenge. Require a fresh challenge after modifying approved scope or duration. A signature proves possession of a registered key, not necessarily that a biometric was used; claim verified-user assurance only where the registration and platform mechanism establish that property. Do not invent remote biometric attestation. Browser approvals use fresh account authentication and CSRF-protected confirmation rather than pretending to be signed mobile approvals.

### Device management API

| Method and path | Semantics |
| --- | --- |
| `POST /account/api/authenticators/challenge` | Begin elevated registration |
| `POST /account/api/authenticators` | Complete registration with proof |
| `GET /account/api/authenticators` | List own registered authenticators |
| `PATCH /account/api/authenticators/{id}` | Rename; no key replacement or expanded trust |
| `DELETE /account/api/authenticators/{id}` | Revoke, terminate subscriptions |
| `PUT /account/api/authenticators/{id}/notification` | Update a device-bound notification subscription |
| `DELETE /account/api/authenticators/{id}/notification` | Disable push without revoking trust |

The app never receives another authenticator's private key. Registering a second authenticator, increasing capabilities, exporting recovery information and revoking other trusted devices may require fresh authentication under policy.

## 8. Backchannel authentication and notifications (Phase 4)

Use OpenID Connect CIBA for the use case where a registered client needs to authenticate a user through a separate device. Implement **CIBA poll mode** initially. The client authenticates to the backchannel endpoint, supplies a policy-allowed user hint and requested scopes, receives an `auth_req_id` and polls the standard token endpoint. The authorization server authenticates the user and obtains consent on the phone or browser, then issues ordinary user credentials for that client. Use the CIBA binding message where needed to correlate devices. Do not allow arbitrary unsolicited login prompts to any email address; enforce client eligibility, user relationship, consent, prompt quotas and anti-enumeration behavior.

```mermaid
sequenceDiagram
    participant C as Registered client
    participant I as ID / OIDC provider
    participant P as Trusted phone
    C->>I: Authenticated CIBA backchannel request
    I-->>C: auth_req_id, expires_in, interval
    I-->>P: Wake-up / in-app event
    P->>I: Fetch authenticated request details
    P->>P: Review + required user verification
    P->>I: Signed authentication/consent decision
    C->>I: Token request (CIBA grant + auth_req_id)
    I-->>C: User ID/access token as authorized
```

Advertise the standard backchannel endpoint and supported token delivery modes in OIDC metadata only once implemented. Support the standard `urn:openid:params:grant-type:ciba` token grant and specified errors/poll timing. CIBA requires a properly authenticated client; native public clients and unregistered agents should use existing device or authorization-code flows unless an appropriate confidential-client arrangement exists. The existing Phase 1 machine client profile is client-credentials-only; enabling CIBA for a client is a separate explicit permission, not implied by machine enrollment.

CIBA's poll/ping/push delivery modes refer to delivering the authentication result to the relying client; they are distinct from APNs/FCM notification delivery to the human's phone. Implementing phone notifications does not require CIBA Push Mode. Ping/push modes, pairwise subject handling and any additional CIBA profiles require separate conformance work before being advertised.

### Notification service

The approval engine emits durable events after committing state. A worker dispatches notifications to a user's eligible registered devices, retries with deduplication and drops expired requests. When the app is open, an authenticated event stream can deliver the same event. The pending approval list remains authoritative if delivery fails.

```go
type Notification struct {
    SubscriptionID string
    EventID        string
    RequestID      string // optional opaque hint; no secret
    ExpiresAt      time.Time
}

type Notifier interface {
    Notify(context.Context, Notification) error
}
```

The notification carries no token, sensitive path, approval capability or private operation detail. The phone fetches details from the configured issuer after authenticating, never from an arbitrary URL in the notification. A lock-screen action may open the app but must not authorize a sensitive operation without the same verification as an in-app decision.

For native push, support APNs and FCM adapters. For the official app, a shared Wanix notification gateway may be required because the publisher controls app-specific platform credentials. A self-hosted issuer can opt into that delivery service using narrowly scoped gateway credentials; it sends only routing metadata and opaque event identifiers. The gateway cannot approve requests, authenticate users or mint ID tokens. Alternatively a self-hosted operator can use their own compatible app/push credentials, or disable push and use foreground polling/events. APNs/FCM are external dependencies for background delivery, not for self-hosted authorization itself.

## 9. Delegated authority and scoped grants (Phase 5)

The central distinction is between authentication (who is acting), approval (whether a particular human has agreed) and authorization (what the actor may actually do). A grant is an issuer-maintained record of authorization with a bounded lifetime. A token is the presentation credential for exercising all or a subset of that grant. Neither a positive approval response nor knowledge of a grant ID is itself a credential.

The general grant mechanism is useful for agents, temporary administrative access, just-in-time permissions and service-to-service delegation. It should not require an OIDC login on behalf of the human approving the grant.

### Grant contents

| Field | Purpose |
| --- | --- |
| `id` | Stable opaque grant identifier |
| `issuer` | Identity authority issuing the grant |
| `subject` | Principal permitted to exercise it |
| `client_id` | Client allowed to obtain tokens from the grant |
| `authorizer` | Human or policy that authorized it; audit metadata, not an impersonation identity |
| `resource` | Exactly one registered resource audience |
| `authorization_details` | Resource-specific actions, identifiers and constraints |
| `created_at`, `not_before`, `expires_at` | Absolute bounds |
| `approval_id` | Originating approval request, if any |
| `policy_revision` | Policy revision at issuance |
| `binding` | Required proof-of-possession key or authenticated session, if configured |
| `revoked_at` | Terminal revocation time, if revoked |

A machine's subject remains `machine:<uuid>` when a human grants it authority. A user or ordinary OAuth application can request its own temporary grant as well, subject to the same eligibility checks. The authorizer is recorded internally; resource tokens should not expose the authorizer's identity unless needed and explicitly allowed. Grants issued to a user through a particular OAuth client cannot be silently reused by another client.

For example, a build agent can be permitted to write exactly one output directory for 15 minutes. It cannot write a sibling directory, access a different root or renew that permission indefinitely. The resource server must implement those distinctions; ID cannot guarantee path confinement by signing a token containing a string.

### Policy

A resource registers its audience, allowed authorization detail types, allowed requesters, approver resolution rule, maximum duration, and enforcement capabilities. A small policy interface returns one of three outcomes:

```text
allow        grant within calculated constraints, without a prompt
deny         fail closed with a bounded reason
approval     require a decision from an eligible user or role
```

The absence of a rule means deny. A requester cannot nominate an arbitrary approver or choose its own assurance level. An approver may narrow, not enlarge, the permitted request. A positive approval does not override a resource's current policy or ownership. Automatic grants use the same durable records and audit trail as human-approved grants.

```yaml
# Illustrative configuration; extension schema is not frozen.
resources:
  - id: project-files
    audience: https://files.example.com/api
    authorization_types: [filesystem_access]
    grant_policy:
      requester_profiles: [build-agent]
      max_duration: 15m
      approver: resource_owner
      mode: approval
      require_user_verification: true
      require_sender_constraint: true
```

`resource_owner` is a trusted resource-defined relationship, not a caller-provided user ID. A resource may offer a trusted authorization callback or register ownership metadata. Fail closed if the relation cannot be established. An arbitrary HTTP URL in a request is not a valid policy callback or audience. Restrict callback destinations to configured resources.

Avoid introducing a policy DSL in v1. Start with declarative eligibility, resource-specific validation, maximum lifetimes and explicit allow/deny/approval rules. An embeddable interface permits more sophisticated policy later. Resource policies such as namespace export restrictions remain in the resource server even when ID supplies the credential.

### Grant redemption

Use a proposed narrowly defined OAuth extension grant at the existing token endpoint:

```http
POST /oidc/token HTTP/1.1
Host: auth.example.com
Content-Type: application/x-www-form-urlencoded

 grant_type=urn:wanix:id:grant-type:authorization-request
 &authorization_request_id=ar_01
 &client_id=machine%3A...
 &client_assertion_type=urn%3Aietf%3Aparams%3Aoauth%3Aclient-assertion-type%3Ajwt-bearer
 &client_assertion=<fresh signed assertion>
 &resource=https%3A%2F%2Ffiles.example.com%2Fapi
```

Whitespace is illustrative only. This grant type is a proposal, not an existing OAuth standard. Use a registered, stable URI identifier before freezing v1. An existing authenticated user client needs equivalent binding to the initiating client and user session; public clients use an authenticated request session plus a proof-of-possession mechanism where supported. Do not accept an authorization request ID as a bearer code. Phase 5 extends the permitted grants for a machine client only when explicitly configured; Phase 1 behavior remains unchanged by default.

Upon successful redemption, atomically complete the request and create the grant exactly once. Issue a token whose effective permissions are bounded by the approved grant, client eligibility and live resource policy. A dropped response must be safely recoverable by the same authenticated requester within the redemption window, without creating another grant or extending the original expiry. Repeated token issuance is allowed only while the resulting grant is active and the client proves the same authorized identity/binding.

For subsequent tokens, accept the grant identifier in a separate documented extension parameter/grant flow (working proposal: `grant_type=urn:wanix:id:grant-type:resource-grant&grant_id=g_01`). No refresh token is necessary for machines. Reject scope or detail expansion, audience substitution, expired grants, unauthorized clients, and requests that fail proof requirements. Where a user needs ordinary long-term delegation, use a separate explicit OAuth consent/refresh grant rather than disguising it as a renewable temporary approval.

### Example access token

```json
{
  "iss": "https://auth.example.com/oidc",
  "sub": "machine:018f0a00-0000-7000-8000-000000000001",
  "client_id": "machine:018f0a00-0000-7000-8000-000000000001",
  "principal_type": "machine",
  "aud": "https://files.example.com/api",
  "scope": "files:temporary",
  "grant_id": "g_01",
  "authorization_details": [
    {
      "type": "filesystem_access",
      "root_id": "root-projects",
      "path": "/outputs/build-42",
      "actions": ["read", "write"]
    }
  ],
  "iat": 1796032800,
  "exp": 1796033100,
  "jti": "at-example-01",
  "cnf": {"jkt": "<proof key thumbprint>"}
}
```

A grant-aware resource must require and interpret the structured details; `files:temporary` is not a substitute for the constraints. Use a distinct scope or token profile so legacy scope-only validators cannot accidentally grant unrestricted access. Token expiry is at most the earlier of the normal token TTL and grant expiration. Credential renewal cannot extend the grant. The JWT access token uses the issuer's access token profile; the `grant_id` and registered authorization detail types are ID extensions. The `cnf.jkt` claim is included when using DPoP sender-constrained tokens; omit it for a configured bearer-only resource.

For HTTP APIs, prefer RFC 9449 DPoP as a standardized proof-of-possession option. Resource servers must implement DPoP verification, not merely check that a `cnf` field exists. For 9P and other raw streams, define a separate authenticated attachment or channel-binding mechanism; DPoP's HTTP proof format does not automatically secure raw 9P. A gateway can enforce DPoP at HTTP/WebSocket establishment and bind the resulting principal to that connection, with explicit session-expiry and revocation semantics. The exact WebSocket/browser-compatible credential presentation mechanism remains a protocol decision.

Token exchange (RFC 8693) is a possible later interoperability feature for explicitly delegated or impersonated subject/actor relationships. Do not implement arbitrary exchange of a user token for machine authority, or machine authority for a user token. The initial resource grant design has no need for impersonation.

## 10. Resource server contract and revocation

ID is a credential authority. A protected resource is the final enforcement point. Link's discovery or admission permission does not establish filesystem authorization; Run's executor access does not automatically authorize every namespace export; a dotfs root grant does not authorize other roots even if the content cache contains identical bytes.

```mermaid
sequenceDiagram
    participant C as Client / agent
    participant I as ID
    participant R as Resource server
    participant P as Human approver
    C->>R: Request operation with existing identity
    R-->>C: approval_required (required audience/details)
    C->>I: Request scoped authority
    I-->>P: Pending approval
    P->>I: Verified decision
    C->>I: Redeem approved request
    I-->>C: Resource-scoped access token
    C->>R: Retry with token and proof, if required
    R->>R: Verify claims and current operation policy
    R-->>C: Authorized result
```

This interaction is illustrative; a service may create an approval request on the caller's behalf using an explicitly authorized, authenticated service interface. It must not impersonate the caller or redirect arbitrary credentials to a client-specified issuer. An `approval_required` response carries normalized requirements or a reference to an existing request, not an instruction to execute an untrusted URL. Bind approval to immutable operation details where a single administrative action is being approved; the resource performs its own idempotency and state-version checks at execution. ID does not provide exactly-once resource side effects.

### Token validation

Each resource independently configures trusted issuers, its exact audience, accepted principal types, access token profiles and supported authorization detail schemas. Reject unknown issuer/algorithm, invalid signature, wrong audience, expired/not-yet-valid token, wrong token type, unauthorized client type, unknown required detail type, and missing proof. Do not trust a token-supplied JWKS URL or accept an ID token as an API access token. Use cached issuer keys with controlled refresh and an explicit freshness policy. Compare issuer-qualified subjects rather than unqualified IDs. Validate claims and current access policy on every relevant operation or enforce equivalent session-scoped authority.

Expose a typed principal to application code:

```go
type Principal struct {
    Issuer    string
    Subject   string
    Type      string // user, machine; explicitly recognized values
    ClientID  string
}

type Authority struct {
    Principal Principal
    Audience  string
    Scopes    []string
    Details   []json.RawMessage
    GrantID   string
    ExpiresAt time.Time
}

type Verifier interface {
    Verify(ctx context.Context, presentation Presentation,
        audience string) (Authority, error)
}
```

`Presentation` includes the access token and any required HTTP/channel proof. Verification must not accept caller-supplied identity claims as proof. The resource's operation authorization is separate from the verifier. For example, a filesystem validates the canonical target object and allowed operation under its own semantics, including symlink traversal, rename, directory enumeration, open fids and writes. A path prefix check on raw input is not sufficient.

### Introspection and events

Continue to use the existing authenticated `/oidc/introspect` resource API, extending its response with machine/grant authority fields only for opted-in resources. Return `active:false` for revoked, expired, policy-invalid or wrong-audience credentials. Authentication failures for the resource itself remain protocol errors. A bearer token must not be introspectable by unrelated resources.

Phase 1 defines `/oidc/revocations?kind=machine&since=<cursor>` and preserves existing default device semantics. Extend to grant revocations with `kind=grant`, and, as needed, a versioned policy-invalidation event feed. Events must be durable, ordered within their cursor domain, audience-filtered and resumable. Retain historical audience associations for objects that have been removed so prior sessions can still be closed. If a cursor is too old, require a resnapshot/revalidation rather than silently skipping events.

| Event | Enforcement |
| --- | --- |
| User/device session revoked | Reject that session's refresh/access authority according to policy; close affected connections |
| Machine revoked | Reject new machine tokens and all machine grant redemptions; invalidate prior tokens and sessions |
| Grant revoked | Reject token issuance; close matching sessions on observing revocation |
| Grant/token expires | Reject further operations; terminate or reauthorize active session at deadline |
| Authenticator revoked | Reject new decisions signed by that key; apply configured lost-device grant/session policy |
| Resource policy or ownership changes | Recheck effective authority, invalidate affected grants/sessions |
| ID unavailable | No new authority issued; existing verification permitted only within configured bounds |

Long-lived connections are not exempt from expiration. Hankoid's existing user-device gateway behavior can remain compatible where configured, but machine and temporary-grant sessions must not outlive their authorized deadline. Maintain an active-session index by issuer, subject, client, grant and resource; revoke selectively. Reauthentication must repeat resource policy and proof checks, not merely extend a timer.

### Availability and freshness

Offline JWT verification bounds exposure by token expiry but cannot discover a newly revoked grant. High-risk resources require online introspection at admission and bounded revalidation. Preserve Phase 1's suggested maximum five-second policy revalidation interval and 15-second failure grace for machine sessions, never beyond token expiry. Other resource profiles may choose stricter or explicit bounded offline behavior. If authorization state becomes stale beyond the allowed budget, fail closed for new operations and terminate affected active sessions. Do not promise immediate revocation across a network partition.

## 11. Credential broker and client interfaces

A factotum-inspired local broker is a useful complement to ID. It owns machine keys, user refresh credentials, token caches and grant request state; other local programs obtain scoped access through it. It can run independently of Hyper9 or be exposed through a restricted namespace service. ID itself remains an ordinary HTTP/OIDC authority.

```go
type TokenRequest struct {
    Audience string
    Scopes   []string
    GrantID  string
    Details  []json.RawMessage
}

type CredentialSource interface {
    Token(ctx context.Context, req TokenRequest) (AccessToken, error)
}

type ApprovalClient interface {
    Request(ctx context.Context, req AuthorizationRequest) (RequestHandle, error)
    Status(ctx context.Context, id string) (RequestStatus, error)
    Wait(ctx context.Context, id string) (RequestStatus, error)
    Cancel(ctx context.Context, id string) error
    Redeem(ctx context.Context, id string) (Grant, AccessToken, error)
}

type AccessToken struct {
    Value     string
    Type      string
    ExpiresAt time.Time
}
```

The token source is configured for one explicit identity or credential alias. It does not implicitly fall back from a machine identity to a human identity. A local broker authenticates its callers using OS identity, authenticated IPC or a namespace-scoped attachment; callers cannot nominate a more privileged identity without corresponding local authority. The broker's own request permissions and resource grants may be narrower than the enrolled client's maximum. Prefer broker-mediated signing or request execution for untrusted processes rather than exporting a reusable key or broad bearer credential. If returning a bearer token is necessary, restrict audience, details and duration to the actual caller's grant. Sender-constrained tokens require a usable proof signer or a mediated request interface; returning the token without a signer is insufficient.

Use OS-protected key storage when feasible, with restricted-file fallback for headless systems. Protect the local credential store from unrelated users and tasks, keep secrets out of environment variables, argv, status files and logs, and avoid exposing a broker API that signs arbitrary attacker-chosen bytes. Bind signing operations to a defined protocol, audience and authorized request context. Serialize refresh rotation across local processes, cache by issuer/client/subject/audience/scopes/details/binding, and invalidate on revocation or local unlink.

A possible Hyper9 exposure is `/auth` (or an existing H9 credential interface if available). A mounted broker endpoint supplies restricted credential operations to a task. No synthetic filesystem is mandated by ID and no separate namespace protocol is introduced. The native broker and CLI should be usable on a system with no 9P implementation.

## 12. Mobile and desktop administration

The mobile app is primarily a trust console, not a full distributed desktop. Its essential views are identity/account context, pending approvals, trusted devices, machine enrollments, grants and activity. Grid-specific node status and publications come from Link APIs, not from an ID-maintained duplicate of the registry. A machine can have several Link nodes or no Link node; recent token issuance does not prove a node is online.

```text
Wanix
  Personal Grid                  Switch grid / issuer

  Approvals                       1 pending
    build-agent · Write build artifacts
    /outputs/build-42 · 15 minutes
    Confirm code 274 816           [Review]

  Nodes                           via Link
    laptop       online
    build1       online
    home         offline

  Security                        via ID
    Trusted devices               2
    Enrolled machines             4
    Active grants                 3
    Recent activity
```

The review screen displays the real requester, verified issuer, target resource, actions, time bound and any code to match. Offer deny prominently; allow scope/duration narrowing where the resource type supports it. Never make approval the default action on opening a prompt. Require user verification according to policy, show the completed decision, and indicate when the request is stale or was already decided elsewhere. Push is optional; the foreground event stream and manual refresh are sufficient for the initial version.

The desktop app is a thin native configuration layer around the local services. It manages login, credential alias selection, machine linking/unlinking, service lifecycle and local host permission boundaries. Local host filesystem access must still be granted by the OS or privileged host broker; an ID grant alone cannot bypass native sandbox policy. The desktop app can show an approval code or direct the user to the mobile app, but it should never store a mobile approval private key on behalf of the phone.

The account/admin API is generic to Hankoid. Extend the existing management UI and Phase 1 machine endpoints; add authenticated grant list/revoke, approval history and filtered activity APIs. Proposed endpoints:

```text
GET    /account/api/machines                 # Phase 1
GET    /account/api/authenticators            # Phase 3
GET    /account/api/approvals                 # Phase 2
GET    /account/api/grants                    # Phase 5
GET    /account/api/grants/{id}
DELETE /account/api/grants/{id}
GET    /account/api/activity                 # Phase 6
```

Admin equivalents require an explicit administrative permission and tenant/organization checks, not mere possession of a user session. A grant may be visible to the beneficiary, authorized approver and appropriate administrator, with field-level redaction. Only authorized participants may revoke it, as defined by resource policy. List APIs use pagination, stable IDs, filtering and opaque event cursors. Restrict activity retention and exports; audit metadata can itself be sensitive. Mobile UI work can proceed against mocked APIs before native trusted-device support is complete.

## 13. Standalone use and Grid integration

### Standalone

ID can be useful for any self-hosted application or internal service that needs passkey login, machine authentication, delegated authority and a human-in-the-loop approval channel. Examples include a CLI with device login, a build worker with a machine key, a backup agent requesting access to a remote store, and an admin action that requires phone confirmation. A deployment can use only ordinary OIDC and Phase 1 machines, or add approval and grant features without running a Grid.

```sh
# Illustrative integrated CLI aliases; Hankoid's existing CLI remains.
wanix id login --issuer https://auth.example.com/oidc
wanix id machine enroll --profile build-agent --name worker1
wanix id machines
wanix id approvals
wanix id request --resource https://files.example.com/api \
  --details write-output.json --duration 15m \
  --reason 'Write build artifacts'
wanix id grants
wanix id revoke grant:g_01
```

The request command returns an ID and can wait for a decision. Explicit token output is an advanced CLI mode; default behavior should keep secrets in the broker. Administrative CLI commands authenticate as the user or appropriately authorized admin principal. Commands are proposed UX, not declarations of existing executable flags.

### Wanix Link

Link validates a registry-audience token from ID to authenticate a node's machine or authorized user session. Link owns its registry node ID, transport-key challenge, presence generation, service authorization and peer connection tickets. The machine key proves identity to ID; the transport key proves connectivity identity to Link. The registry establishes the verified binding. Do not use a Link address or ticket as an ID access token or vice versa.

A Link connection may require a temporary grant to a specific node/service or publication action. ID supplies scoped authorization when configured; Link checks target IDs, policy and current generation before minting its own connection ticket. Relay admission and public HTTP gateway authority are distinct audiences/roles. A publicly published service need not expose ID or grant access to private Grid resources. Revoking a machine invalidates associated Link authority, with closure and freshness behavior specified by Link.

### Wanix Run / Hyper9

A Run manager obtains authorization for starting a task on an executor, and independently requests appropriate namespace exports and access to the resource paths the task needs. A remote executor may consume a namespace reference only if its authenticated attachment is allowed by the Hyper9 provider. Namespace references are not bearer tokens. A task should receive only task-scoped credentials or mediated broker operations, not the submitting user's entire refresh-token collection. Run placement scripts get restricted management visibility, not the ability to mint arbitrary grants. ID does not select nodes, start processes or manage namespace mounts.

### dotfs

Register file service audiences and authorization detail types for read/write/delete or other supported operations. File/root IDs and canonical path semantics belong to dotfs. Use separate grants for owner-delegated cloud files, shared roots and temporary task output. A linked machine has no implicit read access to its owner's files. Apply revocation to live mounts and cached authorization, while recognizing that previously disclosed plaintext cannot be recalled. Synchronization and staged commits remain dotfs responsibilities. Owner delegation is a Phase 5 feature or an existing explicit user OAuth consent flow, not an implicit Phase 1 machine permission.

### Example: user-approved remote build

```mermaid
sequenceDiagram
    participant A as Laptop / Run manager
    participant L as Link registry
    participant I as ID
    participant P as Phone
    participant B as Build executor
    participant F as File provider
    A->>L: Discover build node using existing identity
    A->>I: Request executor admission if additional authority needed
    I-->>P: Approval prompt
    P->>I: Signed decision
    A->>I: Redeem executor grant
    A->>L: Obtain service connection authority
    A->>B: Start task with authorized namespace reference
    B->>I: Request task-output authority as its own principal
    I-->>P: Approval prompt if policy requires
    P->>I: Approve bounded write grant
    B->>I: Redeem grant
    B->>F: Authorized attachment / output write
```

This example depicts distinct grants for distinct subjects and audiences; deployments can avoid prompting twice through preapproved narrow policy. Passing a request ID or namespace reference from the laptop to the server does not transfer the laptop's identity. A server may need to use a task-specific delegated principal or scoped broker instead of its machine-wide authority; task identity and secure delegation to individual executions are a later integration design.

## 14. Persistence, events and deployment

Use the existing Hankoid PostgreSQL schema, migrations, transactions and account integration. The Phase 1 specification defines detailed machine/enrollment/replay tables; do not duplicate Hanko users or change its schema. Later tables are logical proposals and may be represented differently as long as the stated uniqueness, transitions, audience separation and retention properties hold.

| Logical table | Essential fields / constraints |
| --- | --- |
| Machines, permissions, enrollments | Existing Phase 1 schema; unique immutable identity/key history, approved permission pairs |
| Authorization requests | ID, type, requester/client/session binding, canonical payload and hash, state, revision, expiry, idempotency key |
| Approver assignments | Request ID, eligible identity/role or trusted policy reference; recheck at decision and redemption |
| Decisions | Request ID, actor, authenticator, exact approved details/hash, signature/proof metadata, time; at most one accepted decision per request |
| Authenticators | ID, owner, public key/thumbprint, trust capabilities, assurance, device label, revoked time |
| Challenges / replay records | Purpose, bound subject/key/request, nonce hash, expiry, consumed time; atomic uniqueness |
| Notification subscriptions | Authenticator ID, provider, protected routing token, status; no approval secrets |
| Grants | Subject/client, audience, details, binding, authorization source, lifetime, revoked time |
| Revocation events | Durable monotonic cursor, affected subject/grant/resource, time, type; historical audience association |
| Audit / outbox | Event ID, actor, target, result, correlation ID, time; transactional publication |

Persist security-sensitive mutations and their audit/revocation events in one transaction. Notification delivery is asynchronous and retryable; it must not roll back an already committed decision. Replay caches for assertions and challenges need consistent storage across server processes and restarts, not just in-memory maps. Store secrets only where necessary; hash opaque codes/nonce secrets, encrypt sensitive refresh/notification data at rest, and restrict audit access. Do not retain raw signed proofs containing reusable credentials or log tokens, assertions, passwords or private keys.

The initial deployment is a single ID server with PostgreSQL and Hanko. The Grid appliance can package these components under H9 while maintaining protected key/storage directories. Offer standalone embedding and ordinary HTTP deployments. A single database and issuer are accepted initial failure points. Back up the database, protected signing keys and configuration; restoring an old snapshot must not silently re-enable revoked credentials. Document recovery procedures, invalidate old sessions/epochs as necessary and rotate keys or re-enroll when recovery cannot establish trustworthy state.

Issuer keys should support planned rotation with overlapping JWKS publication long enough for valid previously issued tokens, and emergency retirement for compromise. The machine and trusted-device key lifecycle is separate. In-place machine key rotation is deferred from Phase 1; re-enroll and revoke. Trust-device replacement similarly requires an elevated enrollment ceremony. Hardware-backed keys and attestation are assurance options, not universal guarantees across runtimes.

## 15. Implementation tracks and dependencies

The phases are independently testable milestones, not a strict serial schedule. Agree on principal, request, decision, grant and resource verification contracts early. Phase 1 machine identity and Phase 2 approvals can proceed independently. Mobile teams can use mocks; resource enforcement work can begin with signed fixture tokens.

```mermaid
flowchart TD
    B[Existing Hankoid / Hanko] --> P1[1. Machine identity]
    B --> P2[2. Generic approval lifecycle]
    P2 --> P3[3. Trusted authenticators]
    P1 -. reusable key / replay patterns .-> P3
    P2 --> P4[4. CIBA and notifications]
    P3 --> P4
    P1 --> P5[5. Grants and resource enforcement]
    P2 --> P5
    P3 -. mobile decision assurance .-> P5
    P1 --> P6[6. Integrated mobile administration]
    P2 --> P6
    P3 --> P6
    P4 --> P6
    P5 --> P6
```

Phase 5 does not inherently require phone push or CIBA. Browser-approved grants can ship before Phase 3/4, provided the requested assurance policy allows them. The foreground mobile approval workflow can ship before push integration. Phase 3 needs the decision API and key registration machinery; its platform key algorithms need not be the same as Phase 1. CIBA is optional for generic grants. Phase 6 represents integrated UX, not a reason to delay earlier management endpoints.

| Track | Deliverable | Parallel strategy |
| --- | --- | --- |
| Machine enrollment | Phase 1 endpoints, profile policy, key proof, token issuance | Existing browser approval UI; exact Phase 1 contract |
| Approval engine | Request persistence, state machine, policy hooks, browser decision path | Fake principals and resource schema |
| Trusted devices | Key registration, challenges, signed decisions, recovery/revocation | Mock approval API; independent platform implementation |
| Native client | OIDC/PKCE login, secure local storage, device/approval views | Contract fixtures and fake issuer |
| Notifications / CIBA | Delivery adapters, event stream, standard backchannel poll grant | In-app events first; fake notifier |
| Grants | Detail schemas, grant redemption, token constraints and revocation | Browser approval before trusted-device integration |
| Resource SDK | Token verification, introspection, active session expiry, event consumption | Signed fixtures; fake issuer and policy events |
| Credential broker | CLI and key store, local IPC, credential/source interface | Phase 1 machine tokens plus mock grants |
| Admin UX | Account/organization views, audit, revocation, mobile integration | Per-phase APIs and fixtures |

Suggested package boundaries inside Hankoid (not required repository paths): `oidc/machines`, `oidc/approvals`, `oidc/authenticators`, `oidc/grants`, `oidc/ciba`, `oidc/policy`, `notify`, `credhelper`, `resource`, `frontend` and shared conformance fixtures. Prefer extending existing packages rather than moving everything into a new framework. Link and Run should be able to integrate through a provider-neutral verification/credential interface; they need not import these packages.

### Milestones

1. **Machine identity:** Enroll a headless client, restart it, obtain a resource-specific machine token and revoke it remotely. Use an ordinary test resource; no Grid dependency.
2. **Approvals:** Demonstrate browser-approved and policy-denied generic requests, with transactional state and audit. No token authority implied until a consumer redeems the decision.
3. **Trusted phone:** Native login, elevated authenticator enrollment, signed request-specific decision, lost-device revocation; foreground events without push.
4. **Backchannel authentication:** CIBA poll conformance for explicitly registered confidential clients; background notification delivery when enabled.
5. **Delegated authority:** Browser or phone grants for a machine/agent, temporary resource token issuance, scoped resource enforcement and active-session revocation.
6. **Administration:** Coherent CLI, desktop and mobile experiences, recovery and auditable security history. Integrate Link's registry/publication views in the Grid app.

## 16. Security, conformance and acceptance tests

The threat model includes malicious clients, stolen credentials, replay, approval phishing/fatigue, cross-tenant access, malicious or compromised notification services, untrusted tasks, resource-server outages and database restoration. ID is a high-value trust root. A compromised issuer signing key can undermine resource trust; a compromised resource server can disregard its own enforcement. The system does not protect already disclosed data from a malicious authorized executor or promise offline immediate revocation.

Default-deny policies, exact audience checks, replay protection, key separation, short-lived tokens, narrow resource grants, explicit user intent and bounded authorization freshness are core requirements. Never ask a human to approve an opaque request without showing the meaningful operation. Treat reason strings and display names as untrusted data; escape them in UI and limit length. Use request correlation IDs, not secrets, for diagnostics. Apply rate limits to enrollment, token issuance, request creation, approver prompts, challenge generation and poll operations. High-risk operations should require number matching or a deliberate foreground review and user verification; do not rely on notification acceptance alone.

| Test area | Minimum cases |
| --- | --- |
| Backward compatibility | Existing Hanko/OIDC login, device flow, refresh rotation and user-device gateway behavior preserved; extensions disabled by default |
| Machine enrollment | Proof-bound redemption, subset approval, lost response retry, concurrent polls, quota, denied/expired codes, unknown profile, revoked key |
| Client assertions | Wrong key, issuer/client mismatch, audience mismatch, stale/future assertion, algorithm substitution, replay across replicas and restarts |
| Principal separation | Machine token cannot access userinfo, user-only routes or owner's resources without explicit authority; cross-issuer identity collision rejected |
| Approval lifecycle | Requester/approver authorization, immutable details, idempotency conflict, concurrent decisions, expiration/cancel/redeem race, policy change |
| Trusted devices | Bootstrap requires recent authentication; signature bound to exact request, scope, revision, issuer, endpoint and nonce; revoked device cannot decide |
| Notification | Duplicate, stale and forged wake-ups cannot authorize; app can recover pending requests without push; sensitive data not in notification |
| CIBA | Registered-client restrictions, valid user consent, binding message, polling interval/errors, client-bound auth_req_id and standard token result |
| Grant scope | Wrong subject, wrong client, wrong audience, unsupported details, path/object escape, expanded duration, policy shrink, duplicate redemption |
| Proof of possession | Bearer-only mode explicit; when required, missing or invalid proof, wrong confirmation key and proof replay rejected |
| Resource sessions | Expiry while connection open, machine/grant revoke, stale feed, policy invalidation, introspection failure, reconnect and reauthorization |
| Administration | Tenant/owner isolation, admin authorization, CSRF where applicable, audit redaction, lost-device recovery and revoke |
| Persistence | Atomic event/decision/grant mutation, replay protection after restart, backup/restore without unnoticed credential resurrection |

Add cross-component conformance tests with a fake Link registry, a fake Run executor and a small file resource. None needs production H9 or Link to validate the ID protocol. Use shared positive and negative JWT/JWS fixtures, deterministic clock and replay tests, fake push delivery and explicit test resource policies. Validate the actual resource operation, not merely receipt of a token. Test that a build agent can write a permitted output but cannot read unrelated private files or keep writing after expiry.

## 17. Architectural decisions and open questions

### Established direction

- Wanix ID is the generic identity and authorization component, built by extending Hankoid rather than inventing a second account system. It is independently useful and self-hostable.
- Human accounts, machine principals, user device sessions, trusted authenticators and grants are distinct concepts. Machines and agents do not inherit user identities.
- The phone is a human approval/administration interface, with push as optional notification delivery, not an authorization credential. A phone need not be a Grid node.
- Identity issuance, network admission and resource enforcement are independent. Link, Run, Hyper9 and dotfs consume scoped authority through explicit contracts.
- Phase 1 is a key-based, human-approved machine enrollment flow compatible with existing Hankoid device flow. The detailed Phase 1 document remains the implementation reference.

### Proposed v1 choices

- Generic approval engine with immutable typed requests, first eligible terminal decision, browser and signed-mobile channels, durable audit and bounded lifetimes.
- Native OIDC/PKCE login plus separate trusted-device registration; ES256 for platform approval keys where useful, Ed25519 for Phase 1 machine enrollment.
- CIBA poll mode for explicitly registered confidential clients; native push is independent and optional.
- Structured resource grants inspired by RFC 9396; a narrow extension grant for redemption rather than implicit user impersonation.
- Resource-local verification, audience-filtered revocation, active-session expiry and optional DPoP for HTTP; no assumption that HTTP proof directly maps to raw 9P.
- Foreground app and static/fake credential integrations before shared push infrastructure; no required hosted Wanix dependency.

### Remaining work before freezing the protocol

1. Audit the current Hankoid source for concrete endpoint/config/store compatibility, existing user/device claim semantics and reusable code paths. Reconcile Phase 1 profile and management API changes with implementation realities.
2. Finalize approval request, canonicalization and decision schemas, exact challenge/JWS profiles, assurance semantics and test vectors. Review with a security specialist before deploying trusted approvals.
3. Define trusted resource ownership/approver discovery and policy interfaces. Decide how a task-specific principal receives a grant without exposing broader executor authority.
4. Choose stable extension grant identifiers, replay and idempotency semantics, and whether existing OAuth authorization or token exchange standards can cover more of the redemption flow. Specify public-client request binding precisely.
5. Define DPoP and 9P/WebSocket credential presentation, channel binding, expiry and reauthentication; test with browser, native and headless clients.
6. Specify mobile authenticator bootstrap and recovery in the actual Hanko/passkey UX, including platform keystore assurance and lost-device grant policy. No universal remote biometric attestation is assumed.
7. Decide official mobile push delivery packaging, shared notification gateway trust/privacy, and self-hosted application distribution. Foreground approvals remain a baseline without hosted infrastructure.
8. Establish resource event cursor formats, invalidation coverage, key rotation/restore procedures, offline freshness profiles and operational defaults. Preserve existing device behavior while introducing stricter grant sessions.
9. Confirm the desired public naming and CLI aliases (Wanix ID versus Hankoid). No repository rename is assumed.

## References and source notes

Project source documents:

- `hankoid-machine-identity.md` (November 30, 2026): detailed Phase 1 machine identity, key-based enrollment, token, management, persistence and acceptance contracts; primary reference for §5.
- `Linking self-hosted Wanix servers to wanix.io.md` (November 28, 2026): initial account linking, scoped file delegation, reverse tunnel and upstream OIDC concepts. Machine identity and ingress responsibilities have since been separated into ID and Link.
- `wanix-link.md` (November 30, 2026): registry, transport key binding, admission tickets, identity integration and revocation boundaries.
- `wanix-run.md` (November 30, 2026): executor and namespace references, placement, task authority and credential boundaries.
- [Hankoid](https://github.com/progrium/hankoid), [OIDC operator notes](https://github.com/progrium/hankoid/blob/main/oidc/README.md), [OIDC design notes](https://github.com/progrium/hankoid/blob/main/oidc/PLAN.md), [9P gateway](https://github.com/progrium/hankoid/blob/main/gateway/README.md). The earlier Phase 1 document records a documentation review; this synthesis is not a new repository audit.

Relevant standards:

- [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html), [CIBA Core 1.0](https://openid.net/specs/openid-client-initiated-backchannel-authentication-core-1_0-final.html).
- [RFC 6749](https://www.rfc-editor.org/rfc/rfc6749) OAuth 2.0; [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700) OAuth security best current practice; [RFC 7636](https://www.rfc-editor.org/rfc/rfc7636) PKCE; [RFC 8252](https://www.rfc-editor.org/rfc/rfc8252) native apps; [RFC 8628](https://www.rfc-editor.org/rfc/rfc8628) device authorization.
- [RFC 7523](https://www.rfc-editor.org/rfc/rfc7523) JWT client authentication; [RFC 7638](https://www.rfc-editor.org/rfc/rfc7638) JWK thumbprints; [RFC 8037](https://www.rfc-editor.org/rfc/rfc8037) EdDSA; [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) JSON canonicalization.
- [RFC 8707](https://www.rfc-editor.org/rfc/rfc8707) resource indicators; [RFC 9068](https://www.rfc-editor.org/rfc/rfc9068) JWT access tokens; [RFC 9396](https://www.rfc-editor.org/rfc/rfc9396) rich authorization requests; [RFC 9449](https://www.rfc-editor.org/rfc/rfc9449) DPoP; [RFC 8693](https://www.rfc-editor.org/rfc/rfc8693) token exchange.
- [RFC 7662](https://www.rfc-editor.org/rfc/rfc7662) token introspection; [RFC 7009](https://www.rfc-editor.org/rfc/rfc7009) token revocation.

CIBA, rich authorization requests and DPoP were checked against their published specifications when preparing this draft. Machine enrollment, generic approvals, mobile decision signatures, resource-grant redemption and revocation extensions in this document are proposed application contracts, not standards-defined APIs. Production security review and interoperability testing remain required.
