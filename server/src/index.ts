Bun.serve({
  port: 3000,
  fetch: (req, request) => {
    return new Response(JSON.stringify({ message: "Hello World" }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
      },
    });
  },
});
