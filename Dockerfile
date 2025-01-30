FROM rust:1.79

COPY ./api/ ./

WORKDIR "/api"

RUN cargo build --release

EXPOSE 8000

CMD ["/target/release/fpl"]
