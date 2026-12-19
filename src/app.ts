import express, { type ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { authorize, envelope, ToolError } from "./auth.js";
import { State } from "./actions.js";
import { tools } from "./tools.js";

export function createApp(path = "actions_log.jsonl") {
  const app = express();
  const state = new State(path);
  app.disable("x-powered-by");
  app.use(express.json());

  app.get("/tools", (_, res) => {
    res.json(
      Object.entries(tools).map(([name, { description, parameters }]) => ({ name, description, parameters })),
    );
  });
  app.post("/tools/:name", (req, res) => {
    const name = req.params.name;
    if (!Object.hasOwn(tools, name)) throw new ToolError("not_found", "Unknown tool.");
    const input = envelope.parse(req.body);
    const access = authorize(state.db, input);
    const data = tools[name as keyof typeof tools].run(state, access, input.args);
    res.json({ ok: true, data });
  });
  app.post("/reset", (_, res) => {
    state.reset();
    res.json({ ok: true, data: {} });
  });
  app.use(() => {
    throw new ToolError("not_found", "Unknown endpoint.");
  });
  const errors: ErrorRequestHandler = (err, req, res, next) => {
    let status = 500;
    let error = new ToolError("invalid_request", "Could not complete request.");
    if (err instanceof ToolError) {
      error = err;
      status = error.code === "forbidden" ? 403 : error.code === "not_found" ? 404 : 400;
    } else if (err instanceof ZodError || err instanceof URIError || err.status < 500) {
      status = 400;
      error = new ToolError("invalid_request", "Check JSON, identity and arguments against GET /tools.");
    }
    res.status(status).json({ ok: false, error: { code: error.code, message: error.message } });
  };
  app.use(errors);
  return app;
}
