import cron from 'node-cron';
import { VoteCronService } from './voteCronService';

export class CronScheduler {
  
  static initializeCronJobs() {
    cron.schedule('0 * * * *', async () => {
      await VoteCronService.runVoteCronJobs();
    });

    cron.schedule('0 9,18 * * *', async () => {
      await VoteCronService.sendVoteReminders();
    });

    console.log('Cron jobs initialized successfully');
  }
}

