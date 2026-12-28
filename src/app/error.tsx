'use client'
export default function Problem({ reset }: { reset: () => void }) { return <main className="alone"><h1>This page didn’t load</h1><p>Nothing was lost. Check the connection and try again.</p><button onClick={reset}>Try again</button></main> }
