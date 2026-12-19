export function runDoctor(): void {
  console.error('Error: Afterlife is not yet initialized.');
  process.exit(1);
}

export function main(args: string[]): void {
  const command = args[2];
  if (command === 'doctor') {
    runDoctor();
  } else {
    console.log('Afterlife CLI entrypoint. Pass "doctor" to run doctor.');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv);
}
