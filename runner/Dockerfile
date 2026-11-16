ARG RUST_IMAGE=rust:1-slim-bookworm
FROM ${RUST_IMAGE}

RUN useradd --create-home --uid 1000 runner \
 && mkdir -p /usr/local/share/rustlit \
 && chown runner:runner /usr/local/share/rustlit
USER runner
WORKDIR /home/runner/app

ENV TERM=xterm-256color

COPY --chown=runner:runner Cargo.toml ./
RUN mkdir src \
 && echo 'fn main() {}' > src/main.rs \
 && cargo build -v --color never > /tmp/cargo.log 2>&1 \
 && { printf '%s\n' --crate-name main --crate-type bin --edition=2024 \
        -C opt-level=1 -C debug-assertions=on -C strip=debuginfo --color=always; \
      grep -- '--crate-name main ' /tmp/cargo.log \
        | grep -oE -- "-L dependency=[^ '\`]+|--extern [A-Za-z0-9_]+=[^ '\`]+" \
        | sed 's/ /\n/'; \
    } > /usr/local/share/rustlit/rustc-args \
 && grep -q -- '--extern' /usr/local/share/rustlit/rustc-args \
 && rm -rf src /tmp/cargo.log

COPY --chmod=0755 run.sh /usr/local/bin/rustlit-run
CMD ["/usr/local/bin/rustlit-run"]
