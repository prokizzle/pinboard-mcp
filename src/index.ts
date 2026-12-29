#!/usr/bin/env node
import { homedir } from "node:os";
import { main } from "./main.js";

main(process.env, homedir());
