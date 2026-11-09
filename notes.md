# Notes

### Progress
- Mostly functional demo has been produced (features shareable workspace links, collaborative editing, autosaving, and basic code execution)
- AI was used for the UI and for the JS runtime, both of which will be replaced but were added strictly to present an MVP
- AI was also used to generate SQL boilerplate which will likely have to be replaced anyway as project scope increases


### TODO
 - Fiona: Get rust backend working with either docker or wasm. implement login page and handle encryption of sensitive data. HTTPS routing BS that comes with not using a one click serverless solution. Find better alternative for matching urls than regex. Figure out crates problem
 - Kareem: Redesign slop frontend for workspace and design login page, research and potentially implement syntax highlighting for codemirror. Add xterm functionality. Replace randomByte(24).toHex() with nanoid,

### GOALS:
 - Deployment ready by end of week
 - Have linode server rented and domain name purchased.