import { createContext, useContext } from 'react';

/** What the server says about itself at /health. */
export interface ServerInfo {
  /** 'mock' = WhatsApp test mode: nothing reaches real phones. */
  whatsapp: 'mock' | 'cloud';
  /** The in-app WhatsApp preview is available. */
  preview: boolean;
  /** 'built-in' = no real database yet; everything is lost when the server restarts. */
  database: 'built-in' | 'connected';
  /** Login codes over WhatsApp work. */
  otp: boolean;
  /** Schools can register themselves. */
  signup: boolean;
}

export const ServerContext = createContext<ServerInfo>({ whatsapp: 'mock', preview: false, database: 'connected', otp: false, signup: false });
export const useServer = () => useContext(ServerContext);
