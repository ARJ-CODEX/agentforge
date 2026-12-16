# App Building Checklist

- [ ] Research the problem, platform limits, current standards, and comparable products generically before building.
- [ ] Define the smallest complete product: primary workflow, empty states, navigation, data model, offline behavior, and failure states.
- [ ] Build one shared core with installable Android and Windows shells when feasible; do not present a website as the product when installable apps are required.
- [ ] Use clear menus, Back and Close controls, unsaved-change confirmation only when data could be lost, smooth transform/opacity animation, and reduced-motion support.
- [ ] Add a complete guide inside the app and in the repository, a distinct icon, backup/export where user data exists, and a clear Pro path without fake payment details.
- [ ] Optimize startup, CPU, memory, battery, network, bundle size, and rendering. Cancel work cleanly and leave no orphan timers, workers, connections, services, or subprocesses.
- [ ] Test first use as a new user, hostile imports, storage failure, offline use, accessibility, phone and desktop layouts, and repeated automated suites.
- [ ] Permissions reviewed
- [ ] Evidence recorded
- [ ] Limitations stated
