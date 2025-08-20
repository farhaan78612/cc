import { PrismaClient, VoteStatus } from '@prisma/client';
import { PushNotificationService } from './firebaseAdmin';

const prisma = new PrismaClient();

export class VoteCronService {
  
  static async closeExpiredVotes() {
    try {
      const now = new Date();
      
      const expiredVotes = await prisma.vote.findMany({
        where: {
          status: VoteStatus.ACTIVE,
          endDate: {
            lt: now
          }
        },
        include: {
          complex: {
            select: {
              id: true,
              name: true
            }
          },
          ballots: {
            select: {
              voteChoice: true
            }
          }
        }
      });

      if (expiredVotes.length === 0) {
        return;
      }


      const closedVotes = await prisma.vote.updateMany({
        where: {
          id: {
            in: expiredVotes.map(vote => vote.id)
          }
        },
        data: {
          status: VoteStatus.CLOSED,
          updatedAt: now
        }
      });

      for (const vote of expiredVotes) {
        try {
          await this.sendVoteClosedNotification(vote);
        } catch (notificationError) {
          console.error(`Error sending vote closed notification for vote ${vote.id}:`, notificationError);
        }
      }

      return {
        expiredVotesFound: expiredVotes.length,
        votesClosed: closedVotes.count
      };

    } catch (error) {
      console.error('Error closing expired votes:', error);
      throw error;
    }
  }

  private static async sendVoteClosedNotification(vote: any) {
    try {
      const totalVotes = vote.ballots.length;
      const forVotes = vote.ballots.filter((b: any) => b.voteChoice === 'FOR').length;
      const againstVotes = vote.ballots.filter((b: any) => b.voteChoice === 'AGAINST').length;
      
      const notificationTitle = "Vote Closed";
      const notificationBody = `The vote "${vote.title}" has closed. ${totalVotes} votes were cast.`;
      const notificationData = {
        type: "vote_closed",
        voteId: vote.id,
        voteTitle: vote.title,
        complexId: vote.complexId,
        complexName: vote.complex.name,
        totalVotes: totalVotes.toString(),
        forVotes: forVotes.toString(),
        againstVotes: againstVotes.toString()
      };

      await PushNotificationService.sendToComplex(
        vote.complexId,
        notificationTitle,
        notificationBody,
        notificationData
      );
    } catch (error) {
      console.error('Error sending vote closed notification:', error);
      throw error;
    }
  }

  static async sendVoteReminders() {
    try {
      const now = new Date();
      const reminderDate = new Date();
      reminderDate.setDate(now.getDate() + 1); 

      const votesEndingSoon = await prisma.vote.findMany({
        where: {
          status: VoteStatus.ACTIVE,
          endDate: {
            gte: now,
            lte: reminderDate
          },

        },
        include: {
          complex: {
            select: {
              name: true
            }
          }
        }
      });

      for (const vote of votesEndingSoon) {
        try {
          const hoursRemaining = Math.ceil((vote.endDate.getTime() - now.getTime()) / (1000 * 60 * 60));
          
          const notificationTitle = "Vote Ending Soon";
          const notificationBody = `The vote "${vote.title}" ends in ${hoursRemaining} hours. Make sure to cast your vote!`;
          const notificationData = {
            type: "vote_reminder",
            voteId: vote.id,
            voteTitle: vote.title,
            complexId: vote.complexId,
            complexName: vote.complex.name,
            hoursRemaining: hoursRemaining.toString()
          };

          const usersWhoHaventVoted = await prisma.user.findMany({
            where: {
              OR: [
                { residingUnits: { some: { complexId: vote.complexId } } },
                { ownedUnits: { some: { complexId: vote.complexId } } }
              ],
              NOT: {
                ballots: {
                  some: {
                    voteId: vote.id
                  }
                }
              }
            },
            select: { id: true }
          });

          if (usersWhoHaventVoted.length > 0) {
            await PushNotificationService.sendToComplex(
              vote.complexId,
              notificationTitle,
              notificationBody,
              notificationData
            );
          }

        } catch (notificationError) {
          console.error(`Error sending vote reminder for vote ${vote.id}:`, notificationError);
        }
      }

      return {
        votesEndingSoon: votesEndingSoon.length
      };

    } catch (error) {
      console.error('Error sending vote reminders:', error);
      throw error;
    }
  }

  static async runVoteCronJobs() {    
    try {
      const [closedVotesResult, remindersResult] = await Promise.all([
        this.closeExpiredVotes(),
        this.sendVoteReminders()
      ]);

      return {
        success: true,
        closedVotes: closedVotesResult,
        reminders: remindersResult
      };

    } catch (error) {
      console.error('Error running vote cron jobs:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }
}