FROM docker:27-cli

RUN apk add --no-cache nodejs

WORKDIR /updater

COPY *.js ./

ENTRYPOINT ["node"]
CMD ["updater.js"]
