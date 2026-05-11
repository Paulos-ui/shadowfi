import type { NextPage } from 'next';
import Head from 'next/head';
import dynamic from 'next/dynamic';

// Disable SSR for Dashboard — wallet adapters require browser context
const Dashboard = dynamic(() => import('../components/Dashboard'), { ssr: false });

const Home: NextPage = () => (
  <>
    <Head>
      <title>ShadowFi — Private Cross-Chain Credit Protocol</title>
      <meta name="description" content="Institutional-grade confidential lending on Solana." />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    </Head>
    <Dashboard />
  </>
);

export default Home;
