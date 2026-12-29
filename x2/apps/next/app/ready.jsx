"use client";
import { useEffect } from "react";
export default function Ready({ name }) {
  useEffect(() => { document.body.dataset.ready = name; }, [name]);
  return null;
}
