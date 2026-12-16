# The forwarder publishes an environment on 127.0.0.1 of the Mac (ADR-064). It joins the
# default network and the environment's internal one and only relays TCP with socat: it
# never runs code of a pull request.
ARG ALPINE_IMAGE
FROM ${ALPINE_IMAGE}
RUN apk add --no-cache socat
USER nobody
ENTRYPOINT ["socat"]
